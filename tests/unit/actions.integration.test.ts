import { randomBytes } from 'node:crypto'
import { mkdtempSync, promises as fs, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ActionDef } from '@shared/actions'
import { DEFAULT_SETTINGS, type PromptRequest, type PromptResponse, type SessionNode } from '@shared/types'
import { ActionRunner } from '../../src/main/actions/ActionRunner'
import { KnownHosts } from '../../src/main/ssh/KnownHosts'
import { SshManager } from '../../src/main/ssh/SshManager'
import { Secrets } from '../../src/main/store/Secrets'
import { canEmulateHost, isRoot, onPath } from '../support/platform'
import { autoUnlock } from '../support/vault'
import { startTestServer, type TestServer, type TestServerOptions } from '../support/testServer'

let dir: string
let root: string
let server: TestServer | null = null

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'linterm-act-'))
  root = join(dir, 'remote')
  await fs.mkdir(root)
})
afterEach(async () => {
  await server?.close()
  server = null
  rmSync(dir, { recursive: true, force: true })
})

type Responder = (req: PromptRequest) => PromptResponse

async function setup(opts: Partial<TestServerOptions> = {}) {
  server = await startTestServer({ root, password: 'pw', realExec: {}, ...opts })
  const session: SessionNode = {
    id: 'sess-1',
    kind: 'session',
    name: 'web-01',
    config: { protocol: 'ssh', host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'gray', keepaliveSec: 0, rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
  }
  const prompts: PromptRequest[] = []
  const respond: { fn: Responder } = { fn: () => ({ ok: false }) }
  const data = new Map<string, string>()
  const exits = new Map<string, number | null>()
  const secrets = new Secrets(join(dir, 'secrets.json'), {
    available: () => true,
    backend: () => 'test',
    encrypt: (s) => Buffer.from(s).reverse(),
    decrypt: (b) => Buffer.from(b).reverse().toString()
  }, autoUnlock())
  const ssh = new SshManager({
    getSession: async (id) => (id === session.id ? session : undefined),
    getSettings: () => ({ ...DEFAULT_SETTINGS, agentUseSystem: false }),
    secrets,
    knownHosts: new KnownHosts(join(dir, 'known_hosts.json')),
    events: {
      status: () => undefined,
      data: (paneId, d) => data.set(paneId, (data.get(paneId) ?? '') + d),
      shellClosed: () => undefined,
      prompt: async (_c, req) => (req.kind === 'hostKey' ? { ok: true } : req.kind === 'password' ? { ok: true, value: 'pw' } : { ok: false })
    }
  })
  const memory = new Map<string, string>()
  const runner = new ActionRunner({
    ssh,
    prompt: async (_c, req) => {
      prompts.push(req)
      return respond.fn(req)
    },
    secrets: {
      available: () => true,
      get: (id) => secrets.get(id, 'sudo'),
      set: (id, v) => secrets.set(id, 'sudo', v),
      remove: (id) => secrets.remove(id, 'sudo')
    },
    memory,
    onExit: (paneId, code) => exits.set(paneId, code)
  })
  const r = await ssh.connect('c1', 'sess-1')
  expect(r).toEqual({ ok: true, value: undefined })
  const run = async (action: Partial<ActionDef>, paneId = 'p1', params: Record<string, string> = {}, secretValues?: Record<string, string>) =>
    runner.run({
      connId: 'c1',
      paneId,
      cols: 100,
      rows: 30,
      params,
      folder: ['Customers', 'Web'],
      secrets: secretValues,
      action: { id: 'a1', name: 'Test', description: '', script: 'echo hi', files: [], params: [], sudo: false, ...action }
    })
  const waitExit = async (paneId = 'p1', ms = 8000): Promise<number | null> => {
    const start = Date.now()
    while (!exits.has(paneId)) {
      if (Date.now() - start > ms) throw new Error(`Keine Rückmeldung. Ausgabe: ${data.get(paneId) ?? ''}`)
      await new Promise((r) => setTimeout(r, 20))
    }
    return exits.get(paneId)!
  }
  /** Bleibt im entfernten Temp-Ordner etwas liegen? */
  const leftovers = (): string[] => readdirSync(root).filter((n) => n.startsWith('linterm-action.'))
  return { ssh, runner, run, waitExit, data, exits, prompts, respond, secrets, memory, leftovers }
}

describe.skipIf(!canEmulateHost)('Aktionen über SSH', () => {
  it('überträgt Skript und Dateien (auch binär, 5 MB), setzt Variablen und meldet Exit-Code 0', async () => {
    const t = await setup()
    const local = join(dir, 'local')
    await fs.mkdir(local)
    const big = randomBytes(5 * 1024 * 1024)
    await fs.writeFile(join(local, 'paket.bin'), big)
    await fs.writeFile(join(local, 'conf.txt'), "master: salt.example\nmit 'quote' und \\backslash\n")
    const r = await t.run(
      {
        script: [
          '#!/bin/sh',
          'set -e',
          'echo "host=$LINTERM_HOST port=$LINTERM_PORT user=$LINTERM_USER session=$LINTERM_SESSION"',
          'echo "id=$LINTERM_SESSION_ID folder=$LINTERM_FOLDER protocol=$LINTERM_PROTOCOL action=$LINTERM_ACTION"',
          'case "$LINTERM_WORKDIR" in */linterm-action.*) [ "$LINTERM_WORKDIR" = "$(pwd)" ] && echo workdir=ok ;; esac',
          'echo "master=$MASTER"',
          'cat conf.txt',
          'wc -c < paket.bin',
          'cksum < paket.bin'
        ].join('\n'),
        files: [join(local, 'paket.bin'), join(local, 'conf.txt')],
        params: [{ name: 'MASTER', label: '', default: 'std' }]
      },
      'p1',
      { MASTER: "salt'master $x" }
    )
    expect(r).toEqual({ ok: true, value: undefined })
    expect(await t.waitExit()).toBe(0)
    const out = t.data.get('p1') ?? ''
    expect(out).toContain(`host=127.0.0.1 port=${server!.port} user=`)
    expect(out).toContain('session=web-01')
    expect(out).toContain('id=sess-1 folder=Customers/Web protocol=ssh action=Test')
    expect(out).toContain('workdir=ok')
    expect(out).toContain("master=salt'master $x")
    expect(out).toContain("mit 'quote' und \\backslash")
    expect(out).toContain(String(big.length))
    // Prüfsumme lokal mit derselben Methode berechnen
    const { execFileSync } = await import('node:child_process')
    const sum = execFileSync('cksum', { input: big }).toString().trim()
    expect(out).toContain(sum)
    expect(out).not.toContain('linterm-started')
    expect(t.leftovers()).toEqual([])
  }, 30_000)

  it('passes secret parameters to the script and masks them in the output', async () => {
    const t = await setup()
    const out = join(dir, 'secret-out.txt')
    const r = await t.run(
      {
        script: ['#!/bin/sh', 'set -e', 'printf %s "$TOKEN" > "$OUT"', 'echo "token is $TOKEN"', 'echo "plain is $PLAIN"'].join('\n'),
        params: [
          { name: 'TOKEN', label: '', default: '', secret: true },
          { name: 'PLAIN', label: '', default: '' },
          { name: 'OUT', label: '', default: '' }
        ]
      },
      'p1',
      { PLAIN: 'visible', OUT: out },
      { TOKEN: "s3cr'et $value" }
    )
    expect(r).toEqual({ ok: true, value: undefined })
    expect(await t.waitExit()).toBe(0)
    expect(await fs.readFile(out, 'utf8')).toBe("s3cr'et $value")
    const text = t.data.get('p1') ?? ''
    expect(text).toContain('token is ***')
    expect(text).toContain('plain is visible')
    expect(text).not.toContain('s3cr')
    expect(t.leftovers()).toEqual([])
  })

  it('refuses to run without a value for a secret parameter', async () => {
    const t = await setup()
    const r = await t.run({ params: [{ name: 'TOKEN', label: '', default: 'x', secret: true }] }, 'p1', { TOKEN: 'from-renderer' })
    expect(r.ok).toBe(false)
    expect(t.leftovers()).toEqual([])
  })

  it('meldet einen Fehler-Exit-Code und räumt trotzdem auf', async () => {
    const t = await setup()
    await t.run({ script: 'echo kaputt >&2; exit 3' })
    expect(await t.waitExit()).toBe(3)
    expect(t.data.get('p1')).toContain('kaputt')
    expect(t.leftovers()).toEqual([])
  })

  it('nutzt den Interpreter aus der Shebang-Zeile (ohne Ausführungsrecht)', async () => {
    const t = await setup()
    await t.run({ script: '#!/usr/bin/env bash\nset -euo pipefail\narr=(a b c)\necho "bash:${#arr[@]}"' })
    expect(await t.waitExit()).toBe(0)
    expect(t.data.get('p1')).toContain('bash:3')
  })

  // Only the login shells installed here (macOS has no busybox, many systems no dash)
  it.each(
    (
      [
        ['dash', ['dash']],
        ['bash', ['bash']],
        ['busybox sh', ['busybox', 'sh']]
      ] as [string, string[]][]
    ).filter(([, shell]) => onPath(shell[0]!))
  )('funktioniert mit %s als Login-Shell', async (_name, shell) => {
    const t = await setup({ realExec: { shell } })
    await t.run({ script: 'echo "läuft als $(id -un)"' })
    expect(await t.waitExit()).toBe(0)
    expect(t.data.get('p1')).toContain('läuft als')
    expect(t.leftovers()).toEqual([])
  })

  it('meldet fehlende lokale Dateien, bevor etwas auf den Host kommt', async () => {
    const t = await setup()
    const r = await t.run({ files: [join(dir, 'gibtsnicht.sh')] })
    expect(r).toEqual({ ok: false, error: expect.stringContaining('not found') })
    expect(t.leftovers()).toEqual([])
  })

  it('bricht ab, wenn der Tab geschlossen wird (Ordner wird gelöscht)', async () => {
    const t = await setup()
    await t.run({ script: 'echo bereit; sleep 30' })
    const start = Date.now()
    while (!(t.data.get('p1') ?? '').includes('bereit')) {
      if (Date.now() - start > 5000) throw new Error('kein Start')
      await new Promise((r) => setTimeout(r, 20))
    }
    expect(t.leftovers().length).toBe(1)
    t.runner.cancel('p1')
    t.ssh.closeShell('p1')
    const until = Date.now() + 5000
    while (t.leftovers().length && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
    expect(t.leftovers()).toEqual([])
  })
})

// As root the launcher runs without sudo, so there is no prompt to test
describe.skipIf(!canEmulateHost || isRoot)('Aktionen mit sudo', () => {
  it('fragt das sudo-Passwort ab, wiederholt bei falschem Passwort und speichert auf Wunsch', async () => {
    const t = await setup({ sudoPassword: 'geheim' })
    const answers = ['falsch', 'geheim']
    t.respond.fn = (req) => (req.kind === 'sudo' ? { ok: true, value: answers.shift()!, save: true } : { ok: false })
    await t.run({ sudo: true, script: 'echo "sudo=$FAKE_SUDO_ACTIVE"' })
    expect(await t.waitExit()).toBe(0)
    expect(t.prompts.map((p) => p.kind === 'sudo' && p.retry)).toEqual([false, true])
    const out = t.data.get('p1') ?? ''
    expect(out).toContain('sudo=1')
    expect(out).toContain('Sorry, try again.')
    expect(out).not.toContain('linterm-sudo')
    expect(out).not.toContain('geheim')
    expect(await t.secrets.get('sess-1', 'sudo')).toBe('geheim')
    expect(t.leftovers()).toEqual([])

    // Zweiter Lauf: Passwort aus dem Speicher, keine Rückfrage mehr
    t.prompts.length = 0
    await t.run({ sudo: true, script: 'echo zweiter' }, 'p2')
    expect(await t.waitExit('p2')).toBe(0)
    expect(t.prompts).toEqual([])
  }, 20_000)

  it('vergisst ein falsch gespeichertes Passwort und fragt neu', async () => {
    const t = await setup({ sudoPassword: 'neu' })
    await t.secrets.set('sess-1', 'sudo', 'alt')
    t.respond.fn = (req) => (req.kind === 'sudo' ? { ok: true, value: 'neu' } : { ok: false })
    await t.run({ sudo: true, script: 'echo ok' })
    expect(await t.waitExit()).toBe(0)
    expect(t.prompts.length).toBe(1)
    expect(await t.secrets.get('sess-1', 'sudo')).toBeUndefined()
  }, 20_000)

  it('Abbrechen der Abfrage beendet die Aktion und räumt auf', async () => {
    const t = await setup({ sudoPassword: 'geheim' })
    t.respond.fn = () => ({ ok: false })
    await t.run({ sudo: true, script: 'echo darf-nicht-laufen' })
    const code = await t.waitExit()
    expect(code).not.toBe(0)
    expect(t.data.get('p1') ?? '').not.toContain('darf-nicht-laufen')
    const until = Date.now() + 3000
    while (t.leftovers().length && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
    expect(t.leftovers()).toEqual([])
  }, 20_000)

  it('ohne Passwort (NOPASSWD): keine Rückfrage', async () => {
    const t = await setup({ sudoPassword: null })
    await t.run({ sudo: true, script: 'echo "sudo=$FAKE_SUDO_ACTIVE"' })
    expect(await t.waitExit()).toBe(0)
    expect(t.prompts).toEqual([])
    expect(t.data.get('p1')).toContain('sudo=1')
  })
})
