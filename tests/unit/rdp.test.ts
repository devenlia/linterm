import { chmodSync, mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type ConnStatusEvent, type PromptRequest, type PromptResponse, type SessionNode } from '@shared/types'
import { buildRdpArgs, describeRdpFailure, RdpManager } from '../../src/main/rdp/RdpManager'
import { Secrets, type Encryptor } from '../../src/main/store/Secrets'

const enc: Encryptor = { available: () => true, backend: () => 't', encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() }

const session = (over: Partial<SessionNode['config']> = {}): SessionNode => ({
  id: 'rdp-1',
  kind: 'session',
  name: 'Windows-Server',
  config: {
    protocol: 'rdp',
    host: 'win.example',
    port: 3389,
    username: 'admin',
    auth: 'password',
    color: 'none',
    keepaliveSec: 30,
    domain: 'FIRMA',
    rdpResolution: 'dynamic',
    rdpClipboard: true,
    rdpShareHome: false,
    ...over
  }
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'linterm-rdp-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Schein-FreeRDP: liest das Passwort von stdin, schreibt Argumente mit, verhält sich je nach Passwort. */
async function fakeClient(): Promise<string> {
  const path = join(dir, 'xfreerdp3')
  await fs.writeFile(
    path,
    `#!/bin/sh
printf '%s\\n' "$@" > "${dir}/args.txt"
read -r PW
if [ "$PW" = "richtig" ]; then
  echo "[INFO][com.freerdp.client] connected"
  sleep 3
  exit 0
fi
echo "[ERROR][com.freerdp.core] ERRCONNECT_LOGON_FAILURE [0x00020014]" >&2
exit 131
`
  )
  chmodSync(path, 0o755)
  return path
}

describe('RDP', () => {
  it('baut die Argumente je nach FreeRDP-Version', () => {
    const v3 = buildRdpArgs({ path: 'x', version: 3 }, session(), 'admin')
    expect(v3).toEqual(expect.arrayContaining(['/v:win.example:3389', '/u:admin', '/d:FIRMA', '/from-stdin', '/cert:tofu', '/dynamic-resolution', '+clipboard']))
    const v2 = buildRdpArgs({ path: 'x', version: 2 }, session({ rdpResolution: '1280x720', rdpClipboard: false, rdpShareHome: true, domain: '' }), 'admin')
    expect(v2).toContain('/cert-tofu')
    expect(v2).toContain('/size:1280x720')
    expect(v2).not.toContain('+clipboard')
    expect(v2.some((a) => a.startsWith('/drive:home,'))).toBe(true)
    expect(v2.some((a) => a.startsWith('/d:'))).toBe(false)
  })

  it('übersetzt typische Fehler', () => {
    expect(describeRdpFailure('ERRCONNECT_LOGON_FAILURE', 131)).toContain('Anmeldung fehlgeschlagen')
    expect(describeRdpFailure('ERRCONNECT_CONNECT_TRANSPORT_FAILED', 1)).toContain('Port 3389')
    expect(describeRdpFailure('', 7)).toContain('Code 7')
  })

  async function manager(client: string | null, respond: (r: PromptRequest) => PromptResponse) {
    const statuses: ConnStatusEvent[] = []
    const logs: string[] = []
    const prompts: PromptRequest[] = []
    const secrets = new Secrets(join(dir, 'secrets.json'), enc)
    const m = new RdpManager({
      getSession: async () => session(),
      getDefaultUsername: () => DEFAULT_SETTINGS.defaultUsername,
      secrets,
      status: (e) => statuses.push(e),
      log: (_t, text) => logs.push(text),
      prompt: async (_c, r) => {
        prompts.push(r)
        return respond(r)
      },
      findClient: () => (client ? { path: client, version: 3 } : null)
    })
    return { m, statuses, logs, prompts, secrets }
  }

  it('startet FreeRDP, übergibt das Passwort NUR über stdin und speichert es auf Wunsch', async () => {
    const client = await fakeClient()
    const { m, statuses, secrets } = await manager(client, () => ({ ok: true, value: 'richtig', save: true }))
    const r = await m.start('c1', 'rdp-1', 't1')
    expect(r.ok).toBe(true)
    expect(statuses.map((s) => s.status)).toEqual(['connecting', 'ready'])
    const args = await fs.readFile(join(dir, 'args.txt'), 'utf8')
    expect(args).toContain('/v:win.example:3389')
    expect(args).not.toContain('richtig')
    expect(await secrets.get('rdp-1', 'password')).toBe('richtig')
    await new Promise((res) => setTimeout(res, 1200))
    expect(statuses.at(-1)?.status).toBe('closed')
  })

  it('meldet falsches Passwort verständlich und vergisst ein falsch gespeichertes', async () => {
    const client = await fakeClient()
    const { m, secrets, prompts } = await manager(client, () => ({ ok: false }))
    await secrets.set('rdp-1', 'password', 'falsch')
    const r = await m.start('c1', 'rdp-1', 't1')
    expect(!r.ok && r.error).toContain('Anmeldung fehlgeschlagen')
    expect(prompts).toEqual([]) // gespeichertes Passwort wurde verwendet
    await new Promise((res) => setTimeout(res, 100))
    expect(await secrets.get('rdp-1', 'password')).toBeUndefined()
  })

  it('kann eine laufende Sitzung beenden', async () => {
    const client = await fakeClient()
    const { m, statuses } = await manager(client, () => ({ ok: true, value: 'richtig' }))
    await m.start('c1', 'rdp-1', 't1')
    m.stop('c1')
    await new Promise((res) => setTimeout(res, 300))
    expect(statuses.at(-1)?.status).toBe('ready') // kein Fehler nach gewolltem Beenden
  })

  it('nennt den Installationsbefehl, wenn FreeRDP fehlt', async () => {
    const { m } = await manager(null, () => ({ ok: false }))
    const r = await m.start('c1', 'rdp-1', 't1')
    expect(!r.ok && r.error).toMatch(/FreeRDP.*apt install freerdp3-x11/)
  })
})
