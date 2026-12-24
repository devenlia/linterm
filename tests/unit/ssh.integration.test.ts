import net, { type AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, KEY_FILE_MAX_BYTES, agentKeySecretId, credentialSecretId, type ConnStatusEvent, type PromptRequest, type PromptResponse, type SessionConfig, type SessionNode, type Settings, type TransferEvent } from '@shared/types'
import { SftpService } from '../../src/main/sftp/SftpService'
import { KnownHosts } from '../../src/main/ssh/KnownHosts'
import { SshManager } from '../../src/main/ssh/SshManager'
import { Secrets, type Encryptor } from '../../src/main/store/Secrets'
import { StartCommandTrust } from '../../src/main/store/StartCommandTrust'
import { agentSocketPath, hasGnuFind, isWindows, onPath } from '../support/platform'
import { autoUnlock } from '../support/vault'
import { genKey } from '../support/keys'
import { recordingLogger } from '../support/logger'
import { startRefusingAgent } from '../support/refusingAgent'
import type { OpenSocket } from '../../src/main/net/connectTcp'
import { startTestServer, type TestServer } from '../support/testServer'

const enc: Encryptor = {
  available: () => true,
  backend: () => 'test',
  encrypt: (s) => Buffer.from(s).reverse(),
  decrypt: (b) => Buffer.from(b).reverse().toString()
}

type Responder = (req: PromptRequest) => PromptResponse

interface Harness {
  ssh: SshManager
  sftp: SftpService
  secrets: Secrets
  prompts: PromptRequest[]
  statuses: ConnStatusEvent[]
  data: Map<string, string>
  closedShells: string[]
  transfers: TransferEvent[]
  respond: { fn: Responder }
  knownHosts: KnownHosts
  logged: ReturnType<typeof recordingLogger>['entries']
  setSession(config: Partial<SessionConfig>): void
}

let dir: string
let root: string
let server: TestServer | null = null

const realHome = process.env.HOME
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'linterm-it-'))
  root = join(dir, 'remote')
  await fs.mkdir(root)
  // Nie die echten Schlüssel des Benutzers in ~/.ssh anfassen
  process.env.HOME = join(dir, 'home-leer')
})
afterEach(async () => {
  process.env.HOME = realHome
  await server?.close()
  server = null
  rmSync(dir, { recursive: true, force: true })
})

function harness(
  port: number,
  base: Partial<SessionConfig> = {},
  handshakeTimeoutMs?: number,
  settingsPatch: Partial<Settings> = {},
  opts: { id?: string; startCommands?: StartCommandTrust; approved?: string[]; openSocket?: OpenSocket } = {}
): Harness {
  let session: SessionNode = {
    id: opts.id ?? 'sess-1',
    kind: 'session',
    name: 'Test',
    config: { protocol: 'ssh', host: '127.0.0.1', port, username: 'tester', auth: 'password', color: 'gray', keepaliveSec: 0, rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false, ...base }
  }
  const prompts: PromptRequest[] = []
  const statuses: ConnStatusEvent[] = []
  const data = new Map<string, string>()
  const closedShells: string[] = []
  const transfers: TransferEvent[] = []
  const respond: { fn: Responder } = { fn: () => ({ ok: false }) }
  const settings: Settings = { ...DEFAULT_SETTINGS, agentUseSystem: false, ...settingsPatch }
  const secrets = new Secrets(join(dir, 'secrets.json'), enc, autoUnlock())
  const knownHosts = new KnownHosts(join(dir, 'known_hosts.json'), { approved: () => opts.approved })
  const rec = recordingLogger()
  const ssh = new SshManager({
    getSession: async (id) => (id === session.id ? session : undefined),
    getSettings: () => settings,
    secrets,
    knownHosts,
    log: rec.log,
    handshakeTimeoutMs,
    openSocket: opts.openSocket,
    ...(opts.startCommands ? { startCommands: opts.startCommands } : {}),
    events: {
      status: (e) => statuses.push(e),
      data: (paneId, d) => data.set(paneId, (data.get(paneId) ?? '') + d),
      shellClosed: (paneId) => closedShells.push(paneId),
      prompt: async (_connId, req) => {
        prompts.push(req)
        return respond.fn(req)
      }
    }
  })
  const sftp = new SftpService({
    getSftp: (connId) => ssh.getSftp(connId),
    onTransfer: (e) => transfers.push(e),
    confirm: async () => true,
    trash: async () => undefined
  })
  return {
    ssh,
    sftp,
    secrets,
    prompts,
    statuses,
    data,
    closedShells,
    transfers,
    respond,
    knownHosts,
    logged: rec.entries,
    setSession: (c) => {
      session = { ...session, config: { ...session.config, ...c } }
    }
  }
}

/** Settings with credential profiles; the first one is the SSH default */
const profiles = (...list: { id: string; username: string }[]): Partial<Settings> => ({
  credentials: list.map((p) => ({ name: '', domain: '', ...p })),
  sshCredential: list[0]?.id ?? ''
})

/** Standard-Antworten: Host vertrauen, Passwort "pw" liefern. */
const trustAnd =
  (password: string | string[], save = false): Responder =>
  (req) => {
    if (req.kind === 'hostKey') return { ok: true }
    if (req.kind === 'password' || req.kind === 'passphrase') {
      const list = Array.isArray(password) ? password : [password]
      const value = list.length > 1 ? list.shift()! : list[0]!
      return { ok: true, value, save }
    }
    return { ok: false }
  }

async function waitFor(fn: () => boolean, ms = 4000): Promise<void> {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('Zeitüberschreitung beim Warten')
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('Host keys approved by an administrator', () => {
  it('are accepted without a question; any other key is refused, whatever the user answers', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const first = harness(server.port)
    first.respond.fn = trustAnd('pw')
    expect((await first.ssh.connect('a', 'sess-1')).ok).toBe(true)
    first.ssh.disconnect('a')
    const { fingerprint: genuine } = (await first.knownHosts.get('127.0.0.1', server.port))!

    // The user accepted the key before, but it is not the approved one
    const refused = harness(server.port, {}, undefined, {}, { approved: ['SHA256:other'] })
    refused.respond.fn = trustAnd('pw')
    expect((await refused.ssh.connect('a', 'sess-1')).ok).toBe(false)
    expect(refused.prompts).toEqual([expect.objectContaining({ kind: 'hostKey', approved: ['SHA256:other'], fingerprint: genuine })])

    const accepted = harness(server.port, {}, undefined, {}, { approved: ['SHA256:other', genuine] })
    accepted.respond.fn = trustAnd('pw')
    expect((await accepted.ssh.connect('a', 'sess-1')).ok).toBe(true)
    expect(accepted.prompts.map((p) => p.kind)).toEqual(['password'])
    accepted.ssh.disconnect('a')
  })
})

describe('Another way to the server', () => {
  it('is used instead of a direct connection', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const port = server.port
    const targets: unknown[] = []
    // The address of the session does not exist; only the provided socket leads to the server
    const h = harness(22, { host: 'behind.gateway.invalid' }, undefined, {}, {
      openSocket: (target) => {
        targets.push(target)
        return new Promise((resolve) => {
          const s = net.connect(port, '127.0.0.1', () => resolve(s))
        })
      }
    })
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('a', 'sess-1')).ok).toBe(true)
    expect(targets).toEqual([{ protocol: 'ssh', host: 'behind.gateway.invalid', port: 22 }])
    h.ssh.disconnect('a')
  })

  it('reports its error and is cancelled with the connection', async () => {
    const failing = harness(22, {}, undefined, {}, { openSocket: () => Promise.reject(new Error('The gateway refused the connection.')) })
    expect(await failing.ssh.connect('a', 'sess-1')).toMatchObject({ ok: false, error: expect.stringContaining('The gateway refused the connection.') as string })

    const opened: AbortSignal[] = []
    const waiting = harness(22, {}, undefined, {}, {
      openSocket: (_target, s) => {
        opened.push(s)
        return new Promise((_resolve, reject) => s.addEventListener('abort', () => reject(new Error('aborted'))))
      }
    })
    const result = waiting.ssh.connect('a', 'sess-1')
    await waitFor(() => opened.length > 0)
    waiting.ssh.disconnect('a')
    expect((await result).ok).toBe(false)
    expect(opened[0]!.aborted).toBe(true)
  })
})

describe('Connection log', () => {
  it('logs the steps with timings and why the connection ended, without the password', async () => {
    server = await startTestServer({ root, password: 'pw-Secret-1' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw-Secret-1')
    const ended = () => h.logged.filter((e) => e.msg === 'Connection ended')

    expect((await h.ssh.connect('a', 'sess-1')).ok).toBe(true)
    const stages = h.logged.filter((e) => e.msg === 'Connection stage')
    expect(stages.every((e) => e.level === 'debug' && typeof e.data!.durationMs === 'number')).toBe(true)
    const names = stages.map((e) => e.data!.stage)
    expect(names.slice(0, 3)).toEqual(['tcp', 'handshake', 'auth'])
    expect(names.at(-1)).toBe('ready')
    expect(h.ssh.openCount).toBe(1)
    h.ssh.disconnect('a')
    expect(ended()).toMatchObject([{ level: 'info', data: { connId: 'a', host: '127.0.0.1', port: server.port, reason: 'app' } }])
    expect(h.ssh.openCount).toBe(0)

    expect((await h.ssh.connect('b', 'sess-1')).ok).toBe(true)
    await server.close()
    server = null
    await waitFor(() => ended().length === 2)
    expect(ended()[1]!.data).toMatchObject({ connId: 'b' })
    expect(['server', 'lost', 'error']).toContain(ended()[1]!.data!.reason)
    expect(JSON.stringify(h.logged)).not.toContain('pw-Secret-1')
  })
})

describe('SSH-Verbindung', () => {
  it('fragt bei unbekanntem Host nach und bricht bei Ablehnung ab', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = () => ({ ok: false })
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r.ok).toBe(false)
    expect(h.prompts[0]?.kind).toBe('hostKey')
    expect(h.prompts.some((p) => p.kind === 'password')).toBe(false)
  })

  it('verbindet mit Passwort und merkt sich den Host', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    expect(await h.ssh.connect('c1', 'sess-1')).toEqual({ ok: true, value: undefined })
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'password'])
    expect(h.statuses.at(-1)?.status).toBe('ready')
    h.ssh.disconnect('c1')

    // zweites Mal: kein Host-Key-Dialog mehr
    h.prompts.length = 0
    expect((await h.ssh.connect('c2', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['password'])
    h.ssh.disconnect('c2')
  })

  it('warnt, wenn sich der Host-Schlüssel ändert', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    h.ssh.disconnect('c1')
    const port = server.port
    await server.close()
    // neuer Server, gleicher Port, anderer Schlüssel
    server = await startTestServer({ root, password: 'pw' })
    h.setSession({ port: server.port })
    // Port kann anders sein → für den Test den KnownHosts-Eintrag des neuen Ports simulieren
    if (server.port !== port) await h.knownHosts.trust('127.0.0.1', server.port, 'ssh-ed25519', 'SHA256:alt')
    h.prompts.length = 0
    h.respond.fn = () => ({ ok: false })
    expect((await h.ssh.connect('c3', 'sess-1')).ok).toBe(false)
    const req = h.prompts[0]
    expect(req?.kind).toBe('hostKey')
    expect(req?.kind === 'hostKey' && req.previousFingerprint).toBeTruthy()
  })

  it('fragt bei falschem Passwort erneut (mit Hinweis)', async () => {
    server = await startTestServer({ root, password: 'richtig' })
    const h = harness(server.port)
    h.respond.fn = trustAnd(['falsch', 'richtig'])
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    const pw = h.prompts.filter((p) => p.kind === 'password')
    expect(pw.length).toBe(2)
    expect(pw[1]?.kind === 'password' && pw[1].retry).toBe(true)
    h.ssh.disconnect('c1')
  })

  it('gibt nach drei falschen Passwörtern auf', async () => {
    server = await startTestServer({ root, password: 'richtig' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('falsch')
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain('Login failed')
    expect(h.prompts.filter((p) => p.kind === 'password').length).toBe(3)
    expect(h.ssh.targetOf('c1')?.username).not.toBe('')
  })

  it('speichert das Passwort nur nach erfolgreicher Anmeldung und nutzt es danach', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw', true)
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(await h.secrets.get('sess-1', 'password')).toBe('pw')
    h.ssh.disconnect('c1')
    h.prompts.length = 0
    expect((await h.ssh.connect('c2', 'sess-1')).ok).toBe(true)
    expect(h.prompts.length).toBe(0)
    h.ssh.disconnect('c2')
  })

  it('löscht ein falsch gespeichertes Passwort und fragt neu', async () => {
    server = await startTestServer({ root, password: 'neu' })
    const h = harness(server.port)
    await h.secrets.set('sess-1', 'password', 'alt')
    h.respond.fn = trustAnd('neu')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(await h.secrets.get('sess-1', 'password')).toBeUndefined()
    h.ssh.disconnect('c1')
  })

  it('unterstützt 2FA (keyboard-interactive)', async () => {
    server = await startTestServer({ root, password: 'pw', otp: '123456' })
    const h = harness(server.port)
    h.respond.fn = (req) => {
      if (req.kind === 'keyboardInteractive') return { ok: true, values: ['123456'] }
      return trustAnd('pw')(req)
    }
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.some((p) => p.kind === 'keyboardInteractive')).toBe(true)
    h.ssh.disconnect('c1')
  })

  it('meldet sich mit verschlüsseltem Schlüssel an (Passphrase)', async () => {
    const keys = genKey({ passphrase: 'geheim', cipher: 'aes256-ctr', rounds: 2 })
    const keyPath = join(dir, 'id_test')
    await fs.writeFile(keyPath, keys.private)
    server = await startTestServer({ root, authorizedKey: keys.public })
    const h = harness(server.port, { auth: 'key', keyPath })
    h.respond.fn = trustAnd(['falsch', 'geheim'], true)
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    const pp = h.prompts.filter((p) => p.kind === 'passphrase')
    expect(pp.length).toBe(2)
    expect(await h.secrets.get('sess-1', 'passphrase')).toBe('geheim')
    h.ssh.disconnect('c1')
  })

  it('meldet sich mit unverschlüsseltem Schlüssel ohne Rückfrage an', async () => {
    const keys = genKey()
    const keyPath = join(dir, 'id_plain')
    await fs.writeFile(keyPath, keys.private)
    server = await startTestServer({ root, authorizedKey: keys.public })
    const h = harness(server.port, { auth: 'key', keyPath })
    h.respond.fn = trustAnd('x')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey'])
    h.ssh.disconnect('c1')
  })

  it('meldet fehlende Schlüsseldatei verständlich', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { auth: 'key', keyPath: join(dir, 'gibtsnicht') })
    h.respond.fn = trustAnd('x')
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(!r.ok && r.error).toContain('could not be read')
  })

  it('bricht nicht ab, während der Benutzer einen Dialog liest', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, {}, 300)
    const answer = trustAnd('pw')
    const ssh = h.ssh as unknown as { deps: { events: { prompt: (c: string, r: PromptRequest) => Promise<PromptResponse> } } }
    // Jede Rückfrage dauert länger als das Zeitlimit
    ssh.deps.events.prompt = async (_c, r) => {
      h.prompts.push(r)
      await new Promise((res) => setTimeout(res, 700))
      return answer(r)
    }
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r.ok).toBe(true)
    h.ssh.disconnect('c1')
  })

  it('does not time out while the known hosts file is read or written', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, {}, 300)
    h.respond.fn = trustAnd('pw')
    // Slow disk (e.g. Windows runners, network home folders): longer than the time limit
    const kh = (h.ssh as unknown as { deps: { knownHosts: KnownHosts } }).deps.knownHosts
    const slow = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
      await new Promise((res) => setTimeout(res, 700))
      return fn(...a)
    }
    kh.get = slow(kh.get.bind(kh))
    kh.trust = slow(kh.trust.bind(kh))
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r.ok).toBe(true)
    h.ssh.disconnect('c1')
  })

  it('läuft bei einem stummen Server in ein Zeitlimit', async () => {
    const net = await import('node:net')
    const sockets = new Set<import('node:net').Socket>()
    const silent = net.createServer((sock) => {
      sockets.add(sock)
      sock.on('error', () => undefined)
    })
    await new Promise<void>((res) => silent.listen(0, '127.0.0.1', res))
    const port = (silent.address() as { port: number }).port
    const h = harness(port, {}, 300)
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(!r.ok && r.error).toContain('did not respond as an SSH server')
    for (const sock of sockets) sock.destroy()
    await new Promise((res) => silent.close(() => res(undefined)))
  })

  it('schließt offene Dialoge, wenn der Server während der Anmeldung trennt', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    let signal: AbortSignal | null = null
    const ssh = h.ssh as unknown as {
      deps: { events: { prompt: (c: string, r: PromptRequest, s: AbortSignal) => Promise<PromptResponse> } }
    }
    ssh.deps.events.prompt = (_c, r, s) => {
      if (r.kind === 'hostKey') return Promise.resolve({ ok: true })
      signal = s
      return new Promise(() => undefined) // Benutzer antwortet nie
    }
    const pending = h.ssh.connect('c1', 'sess-1')
    await waitFor(() => signal !== null)
    server.dropAll()
    const r = await pending
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain('during login')
    expect(signal!.aborted).toBe(true)
  })

  it('meldet abgelehnte Verbindungen verständlich', async () => {
    const h = harness(1) // Port 1: niemand hört zu
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/refused|not reachable/)
    // The message is short; what to check is listed separately
    expect(!r.ok && r.error).not.toContain('Verify')
    expect(!r.ok && r.tips?.join(' ')).toContain('Verify')
  })

  it('ends an attempt right away when it is cancelled while the server does not answer', async () => {
    const sockets: net.Socket[] = []
    const silent = net.createServer((s) => void sockets.push(s.on('error', () => undefined))).listen(0, '127.0.0.1')
    try {
      await waitFor(() => silent.listening)
      const h = harness((silent.address() as AddressInfo).port)
      const pending = h.ssh.connect('c1', 'sess-1')
      await waitFor(() => sockets.length === 1)
      h.ssh.disconnect('c1')
      expect(await pending).toEqual({ ok: false, error: 'Cancelled' })
    } finally {
      for (const s of sockets) s.destroy()
      silent.close()
    }
  })

  it('bricht sauber ab, wenn während der Passwortabfrage getrennt wird', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    let release: (r: PromptResponse) => void = () => undefined
    h.respond.fn = (req) => (req.kind === 'hostKey' ? { ok: true } : { ok: false })
    // Passwort-Abfrage hängen lassen, dann trennen
    const ssh = h.ssh as unknown as { deps: { events: { prompt: (c: string, r: PromptRequest) => Promise<PromptResponse> } } }
    const original = ssh.deps.events.prompt
    ssh.deps.events.prompt = (c, r) => (r.kind === 'password' ? new Promise((res) => (release = res)) : original(c, r))
    const pending = h.ssh.connect('c1', 'sess-1')
    await waitFor(() => h.statuses.some((s) => s.status === 'connecting'))
    await new Promise((r) => setTimeout(r, 200))
    h.ssh.disconnect('c1')
    const r = await pending
    expect(r.ok).toBe(false)
    release({ ok: true, value: 'pw' }) // spätes Antworten darf nichts kaputtmachen
  })
})

describe('Shell', () => {
  it('öffnet eine Shell, überträgt Daten, Größe und Ende', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect((await h.ssh.openShell('c1', 'p1', 80, 24, false)).ok).toBe(true)
    await waitFor(() => (h.data.get('p1') ?? '').includes('Welcome'))

    h.ssh.write('p1', 'echo hallo welt\r')
    await waitFor(() => (h.data.get('p1') ?? '').includes('hallo welt\r\n'))

    h.ssh.resize('p1', 132, 40)
    await new Promise((r) => setTimeout(r, 50))
    h.ssh.write('p1', 'size\r')
    await waitFor(() => (h.data.get('p1') ?? '').includes('132x40'))

    // zweite Shell auf derselben Verbindung (Split)
    expect((await h.ssh.openShell('c1', 'p2', 80, 24, false)).ok).toBe(true)
    await waitFor(() => (h.data.get('p2') ?? '').includes('Welcome'))
    expect(server.connections()).toBe(1)

    h.ssh.write('p1', 'exit\r')
    await waitFor(() => h.closedShells.includes('p1'))
    expect(h.closedShells).not.toContain('p2')
    h.ssh.disconnect('c1')
  })

  it('führt Startverzeichnis und Startbefehl aus', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { startDir: "/var/www/it's", startCommand: 'echo gestartet' })
    h.respond.fn = trustAnd('pw')
    await h.ssh.connect('c1', 'sess-1')
    await h.ssh.openShell('c1', 'p1', 80, 24, true)
    // Befehl wird als eine Zeile gesendet (mit sicher gequotetem Pfad) und mit Enter abgeschlossen
    await waitFor(() => (h.data.get('p1') ?? '').includes(`cd -- '/var/www/it'\\''s' && echo gestartet\r\n$ `))
    h.ssh.disconnect('c1')
  })

  it('meldet Verbindungsabbruch und kann neu verbinden', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    await h.ssh.connect('c1', 'sess-1')
    await h.ssh.openShell('c1', 'p1', 80, 24, false)
    server.dropAll()
    await waitFor(() => h.statuses.some((s) => s.status === 'closed'))
    // Nach Abbruch keine "Sitzung beendet"-Meldung (der Status reicht)
    await new Promise((r) => setTimeout(r, 250))
    expect(h.closedShells).toEqual([])
    expect((await h.ssh.openShell('c1', 'p1', 80, 24, false)).ok).toBe(false)

    // Neu verbinden mit derselben ID
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect((await h.ssh.openShell('c1', 'p1', 80, 24, false)).ok).toBe(true)
    h.ssh.disconnect('c1')
  })

  it('ignoriert Schreibzugriffe auf unbekannte Bereiche', () => {
    const h = harness(1)
    expect(() => h.ssh.write('nix', 'x')).not.toThrow()
    expect(() => h.ssh.resize('nix', 10, 10)).not.toThrow()
    expect(() => h.ssh.closeShell('nix')).not.toThrow()
  })
})

describe('SFTP', () => {
  async function connected(): Promise<Harness> {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    return h
  }

  it('listet, legt an, benennt um und löscht', async () => {
    const h = await connected()
    expect(await h.sftp.home('c1')).toEqual({ ok: true, value: '/' })
    await fs.writeFile(join(root, 'b.txt'), 'hallo')
    await fs.writeFile(join(root, '.versteckt'), '')
    expect((await h.sftp.mkdir('c1', '/a-ordner')).ok).toBe(true)
    const list = await h.sftp.list('c1', '/')
    expect(list.ok && list.value.map((e) => e.name)).toEqual(['a-ordner', '.versteckt', 'b.txt'])
    expect(list.ok && list.value[0]!.isDir).toBe(true)
    expect(list.ok && list.value.find((e) => e.name === 'b.txt')!.size).toBe(5)

    // umbenennen + Konflikt
    expect((await h.sftp.rename('c1', '/b.txt', '/c.txt')).ok).toBe(true)
    await fs.writeFile(join(root, 'd.txt'), 'x')
    const conflict = await h.sftp.rename('c1', '/c.txt', '/d.txt')
    expect(conflict.ok).toBe(false)
    expect(!conflict.ok && conflict.error).toContain('already exists')

    // rekursiv löschen
    await fs.mkdir(join(root, 'a-ordner', 'sub'))
    await fs.writeFile(join(root, 'a-ordner', 'sub', 'x'), 'x')
    expect((await h.sftp.remove('c1', ['/a-ordner', '/c.txt'])).ok).toBe(true)
    expect((await fs.readdir(root)).sort()).toEqual(['.versteckt', 'd.txt'])

    const missing = await h.sftp.list('c1', '/gibtsnicht')
    expect(!missing.ok && missing.error).toContain('does not exist')
    h.ssh.disconnect('c1')
  })

  it('lädt Dateien und Ordner hoch und herunter (mit Fortschritt)', async () => {
    const h = await connected()
    const local = join(dir, 'lokal')
    await fs.mkdir(join(local, 'projekt', 'src'), { recursive: true })
    await fs.writeFile(join(local, 'projekt', 'src', 'main.c'), 'int main(){}')
    const big = Buffer.alloc(3 * 1024 * 1024, 7)
    await fs.writeFile(join(local, 'gross.bin'), big)

    const up = await h.sftp.upload('c1', [join(local, 'projekt'), join(local, 'gross.bin')], '/')
    expect(up).toEqual({ ok: true, value: undefined })
    expect(await fs.readFile(join(root, 'projekt', 'src', 'main.c'), 'utf8')).toBe('int main(){}')
    expect((await fs.readFile(join(root, 'gross.bin'))).equals(big)).toBe(true)
    const done = h.transfers.filter((t) => t.status === 'done')
    expect(done.map((t) => t.name).sort()).toEqual(['gross.bin', 'projekt'])
    expect(done.find((t) => t.name === 'gross.bin')!.bytes).toBe(big.length)

    const target = join(dir, 'download')
    await fs.mkdir(target)
    const down = await h.sftp.download('c1', ['/projekt', '/gross.bin'], target)
    expect(down.ok).toBe(true)
    expect(await fs.readFile(join(target, 'projekt', 'src', 'main.c'), 'utf8')).toBe('int main(){}')
    expect((await fs.readFile(join(target, 'gross.bin'))).length).toBe(big.length)
    h.ssh.disconnect('c1')
  })

  it('kann eine Übertragung abbrechen und räumt Reste weg', async () => {
    const h = await connected()
    const local = join(dir, 'riesig.bin')
    await fs.writeFile(local, Buffer.alloc(40 * 1024 * 1024, 1))
    const pending = h.sftp.upload('c1', [local], '/')
    await waitFor(() => h.transfers.some((t) => t.status === 'running' && t.bytes > 0))
    h.sftp.cancel(h.transfers[0]!.id)
    const r = await pending
    expect(r.ok).toBe(true)
    expect(h.transfers.at(-1)?.status).toBe('cancelled')
    await waitFor(() => !existsSync(join(root, 'riesig.bin')))
    h.ssh.disconnect('c1')
  })

  it.each(['upload', 'download'] as const)('keeps the existing file when overwriting it is cancelled (%s)', async (direction) => {
    const h = await connected()
    const [source, target] = direction === 'upload' ? [dir, root] : [root, dir]
    await fs.writeFile(join(source, 'data.bin'), Buffer.alloc(40 * 1024 * 1024, 1))
    await fs.writeFile(join(target, 'data.bin'), 'previous content', { mode: 0o640 })
    const pending = direction === 'upload' ? h.sftp.upload('c1', [join(dir, 'data.bin')], '/') : h.sftp.download('c1', ['/data.bin'], dir)
    await waitFor(() => h.transfers.some((t) => t.status === 'running' && t.bytes > 0))
    h.sftp.cancel(h.transfers[0]!.id)
    await pending
    expect(h.transfers.at(-1)?.status).toBe('cancelled')
    expect(await fs.readFile(join(target, 'data.bin'), 'utf8')).toBe('previous content')
    expect((await fs.readdir(target)).filter((n) => n.endsWith('.part'))).toEqual([])

    // Without a cancel, the file is replaced
    await fs.writeFile(join(source, 'data.bin'), 'new content')
    const r = direction === 'upload' ? await h.sftp.upload('c1', [join(dir, 'data.bin')], '/') : await h.sftp.download('c1', ['/data.bin'], dir)
    expect(r.ok).toBe(true)
    expect(await fs.readFile(join(target, 'data.bin'), 'utf8')).toBe('new content')
    if (process.platform !== 'win32') expect((await fs.stat(join(target, 'data.bin'))).mode & 0o777).toBe(0o640)
    expect((await fs.readdir(target)).filter((n) => n.endsWith('.part'))).toEqual([])
    h.ssh.disconnect('c1')
  })

  it('fragt vor dem Überschreiben und respektiert ein Nein', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    await h.ssh.connect('c1', 'sess-1')
    let asked = 0
    const sftp = new SftpService({ getSftp: (c) => h.ssh.getSftp(c), onTransfer: () => undefined,
      trash: async () => undefined, confirm: async () => (asked++, false) })
    await fs.writeFile(join(root, 'x.txt'), 'remote')
    await fs.writeFile(join(dir, 'x.txt'), 'lokal')
    expect((await sftp.upload('c1', [join(dir, 'x.txt')], '/')).ok).toBe(true)
    expect(asked).toBe(1)
    expect(await fs.readFile(join(root, 'x.txt'), 'utf8')).toBe('remote')
    h.ssh.disconnect('c1')
  })

  it('liefert eine Fehlermeldung, wenn nicht verbunden', async () => {
    const h = harness(1)
    const r = await h.sftp.list('nix', '/')
    expect(!r.ok && r.error).toContain('Not connected')
  })
})

describe('Standard-Benutzername und SSH-Agent', () => {
  it('verwendet den Standard-Benutzernamen, wenn die Session keinen hat', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, profiles({ id: 'p1', username: 'tester' }))
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    const pw = h.prompts.find((p) => p.kind === 'password')
    expect(pw?.kind === 'password' && pw.username).toBe('tester')
    h.ssh.disconnect('c1')
  })

  it('ein fest eingetragener Benutzername hat Vorrang', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: 'tester' }, undefined, profiles({ id: 'p1', username: 'jemand-anders' }))
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    h.ssh.disconnect('c1')
  })

  it('uses the saved password of the default credentials', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, profiles({ id: 'p1', username: 'tester' }))
    await h.secrets.set(credentialSecretId('p1'), 'password', 'pw')
    h.respond.fn = trustAnd('x')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey'])
    h.ssh.disconnect('c1')
  })

  it('tries the password of the session before the one of the credentials', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, profiles({ id: 'p1', username: 'tester' }))
    await h.secrets.set(credentialSecretId('p1'), 'password', 'falsch')
    await h.secrets.set('sess-1', 'password', 'pw')
    h.respond.fn = trustAnd('x')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey'])
    h.ssh.disconnect('c1')
  })

  it('keeps a rejected password of the credentials and asks for this host', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, profiles({ id: 'p1', username: 'tester' }))
    await h.secrets.set(credentialSecretId('p1'), 'password', 'anderer-host')
    h.respond.fn = trustAnd('pw', true)
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    const pw = h.prompts.find((p) => p.kind === 'password')
    expect(pw?.kind === 'password' && pw.retry).toBe(true)
    // Other hosts may still accept it; the entered password is saved for this session
    expect(await h.secrets.get(credentialSecretId('p1'), 'password')).toBe('anderer-host')
    expect(await h.secrets.get('sess-1', 'password')).toBe('pw')
    h.ssh.disconnect('c1')
  })

  it('never sends the password of the credentials for a session with its own username', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: 'tester' }, undefined, profiles({ id: 'p1', username: 'jemand-anders' }))
    await h.secrets.set(credentialSecretId('p1'), 'password', 'pw')
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'password'])
    h.ssh.disconnect('c1')
  })

  it('signs in with the credentials selected in the session', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '', credential: 'p2' }, undefined, profiles({ id: 'p1', username: 'jemand-anders' }, { id: 'p2', username: 'tester' }))
    await h.secrets.set(credentialSecretId('p1'), 'password', 'falsch')
    await h.secrets.set(credentialSecretId('p2'), 'password', 'pw')
    h.respond.fn = trustAnd('x')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey'])
    h.ssh.disconnect('c1')

    // "Connect as …" never uses the credentials
    h.prompts.length = 0
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c2', 'sess-1', { username: 'tester', auth: 'password' })).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['password'])
    h.ssh.disconnect('c2')
  })

  it('meldet verständlich, wenn weder Agent noch Schlüssel vorhanden sind', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { auth: 'agent' })
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(!r.ok && r.error).toContain('Settings')
  })

  it('nutzt LinTerm-Schlüssel mit gespeicherter Passphrase ohne Rückfrage', async () => {
    const keys = genKey({ passphrase: 'geheim', cipher: 'aes256-ctr', rounds: 2 })
    const keyPath = join(dir, 'id_agent')
    await fs.writeFile(keyPath, keys.private)
    // ein kaputter Schlüssel davor wird übersprungen
    const broken = join(dir, 'kaputt')
    await fs.writeFile(broken, 'kein schlüssel')
    server = await startTestServer({ root, authorizedKey: keys.public })
    const h = harness(server.port, { auth: 'agent' }, undefined, {
      agentKeys: [
        { id: 'k0', path: broken, label: '', fingerprint: '' },
        { id: 'k1', path: keyPath, label: '', fingerprint: '' }
      ]
    })
    await h.secrets.set(agentKeySecretId('k1'), 'passphrase', 'geheim')
    h.respond.fn = trustAnd('x')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey'])
    h.ssh.disconnect('c1')
  })

  it('fragt bei LinTerm-Schlüsseln nach der Passphrase und speichert sie', async () => {
    const keys = genKey({ passphrase: 'geheim', cipher: 'aes256-ctr', rounds: 2 })
    const keyPath = join(dir, 'id_agent2')
    await fs.writeFile(keyPath, keys.private)
    server = await startTestServer({ root, authorizedKey: keys.public })
    const h = harness(server.port, { auth: 'agent' }, undefined, {
      agentKeys: [{ id: 'k2', path: keyPath, label: '', fingerprint: '' }]
    })
    h.respond.fn = trustAnd('geheim', true)
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(await h.secrets.get(agentKeySecretId('k2'), 'passphrase')).toBe('geheim')
    h.ssh.disconnect('c1')
  })

  // Braucht OpenSSHs ssh-agent/ssh-add (in schlanken CI-Containern evtl. nicht vorhanden)
  // Windows: the OpenSSH agent there listens on a named pipe, not on the Unix socket this test uses
  const hasSshAgent = !isWindows && ['ssh-agent', 'ssh-add'].every(onPath)
  it.skipIf(!hasSshAgent)('meldet sich über einen echten ssh-agent an und erkennt ihn automatisch', async () => {
    const { spawn, execFileSync } = await import('node:child_process')
    const { resolveAgentSocket, agentStatus } = await import('../../src/main/ssh/agent')
    // Agent-Socket dort ablegen, wo GNOME ihn hätte – SSH_AUTH_SOCK ist dabei NICHT gesetzt
    const runtime = join(dir, 'runtime')
    await fs.mkdir(join(runtime, 'gcr'), { recursive: true })
    const sock = join(runtime, 'gcr', 'ssh')
    const agentProc = spawn('ssh-agent', ['-D', '-a', sock], { stdio: 'ignore' })
    const oldEnv = { xdg: process.env.XDG_RUNTIME_DIR, sock: process.env.SSH_AUTH_SOCK }
    try {
      await waitFor(() => existsSync(sock))
      const keys = genKey({ comment: 'test@linterm' })
      const keyPath = join(dir, 'id_sys')
      await fs.writeFile(keyPath, keys.private, { mode: 0o600 })
      execFileSync('ssh-add', [keyPath], { env: { ...process.env, SSH_AUTH_SOCK: sock }, stdio: 'ignore' })

      process.env.XDG_RUNTIME_DIR = runtime
      delete process.env.SSH_AUTH_SOCK
      const settings = { ...DEFAULT_SETTINGS }
      expect(await resolveAgentSocket(settings)).toEqual({ socket: sock, source: 'detected' })
      const status = await agentStatus(settings)
      expect(status.identities.map((i) => i.comment)).toEqual(['test@linterm'])

      server = await startTestServer({ root, authorizedKey: keys.public })
      const h = harness(server.port, { auth: 'agent' }, undefined, { agentUseSystem: true })
      h.respond.fn = trustAnd('x')
      expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
      h.ssh.disconnect('c1')
    } finally {
      agentProc.kill()
      if (oldEnv.xdg === undefined) delete process.env.XDG_RUNTIME_DIR
      else process.env.XDG_RUNTIME_DIR = oldEnv.xdg
      if (oldEnv.sock !== undefined) process.env.SSH_AUTH_SOCK = oldEnv.sock
    }
  })
})

describe('Agent verweigert, Benutzername abfragen, Verbinden als, Wiederverbinden', () => {
  async function withHome<T>(home: string, fn: () => Promise<T>): Promise<T> {
    // os.homedir() reads HOME on Linux/macOS and USERPROFILE on Windows
    const old = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
    process.env.HOME = home
    process.env.USERPROFILE = home
    try {
      return await fn()
    } finally {
      for (const [k, v] of Object.entries(old)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  }

  it('weicht aus, wenn der System-Agent die Signatur verweigert (LinTerm-Schlüssel)', async () => {
    const keys = genKey({ comment: 'gesperrt@test' })
    const keyPath = join(dir, 'id_k')
    await fs.writeFile(keyPath, keys.private)
    const agent = await startRefusingAgent(agentSocketPath(dir, 'agent.sock'), keys.public)
    server = await startTestServer({ root, authorizedKey: keys.public })
    const stages: string[] = []
    const h = harness(server.port, { auth: 'agent' }, undefined, {
      agentUseSystem: true,
      agentSocket: agentSocketPath(dir, 'agent.sock'),
      agentTryDefaultKeys: false,
      agentKeys: [{ id: 'k', path: keyPath, label: '', fingerprint: '' }]
    })
    const ssh = h.ssh as unknown as { deps: { events: { stage?: (e: { stage: string }) => void } } }
    ssh.deps.events.stage = (e) => stages.push(e.stage)
    h.respond.fn = trustAnd('x')
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r).toEqual({ ok: true, value: undefined })
    expect(agent.signRequests()).toBe(1)
    expect(stages).toEqual(expect.arrayContaining(['tcp', 'handshake', 'auth', 'agentRefused']))
    h.ssh.disconnect('c1')
    await agent.close()
  })

  it('probiert wie OpenSSH die Standardschlüssel in ~/.ssh (mit Passphrase-Abfrage)', async () => {
    const home = join(dir, 'home')
    await fs.mkdir(join(home, '.ssh'), { recursive: true })
    const keys = genKey({ passphrase: 'geheim', cipher: 'aes256-ctr', rounds: 2 })
    await fs.writeFile(join(home, '.ssh', 'id_ed25519'), keys.private)
    const agent = await startRefusingAgent(agentSocketPath(dir, 'agent2.sock'), keys.public)
    server = await startTestServer({ root, authorizedKey: keys.public })
    await withHome(home, async () => {
      const h = harness(server!.port, { auth: 'agent' }, undefined, {
        agentUseSystem: true,
        agentSocket: agentSocketPath(dir, 'agent2.sock'),
        agentTryDefaultKeys: true
      })
      h.respond.fn = trustAnd('geheim', true)
      expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
      expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'passphrase'])
      expect(await h.secrets.get(`defaultkey:${join(home, '.ssh', 'id_ed25519')}`, 'passphrase')).toBe('geheim')
      h.ssh.disconnect('c1')
      // zweites Mal: Passphrase kommt aus dem Schlüsselbund
      h.prompts.length = 0
      expect((await h.ssh.connect('c2', 'sess-1')).ok).toBe(true)
      expect(h.prompts).toEqual([])
      h.ssh.disconnect('c2')
    })
    await agent.close()
  })

  it('fragt nach dem Benutzernamen, wenn keiner gesetzt ist (kein lokaler Name als Ersatz)', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, { credentials: [], sshCredential: '' })
    h.respond.fn = (req) => (req.kind === 'username' ? { ok: true, value: 'tester' } : trustAnd('pw')(req))
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'username', 'password'])
    h.ssh.disconnect('c1')

    h.prompts.length = 0
    h.respond.fn = (req) => (req.kind === 'username' ? { ok: false } : trustAnd('pw')(req))
    const r = await h.ssh.connect('c2', 'sess-1')
    expect(!r.ok && r.error).toBe('Cancelled')
  })

  it('„Verbinden als“ nutzt anderen Benutzer, ohne Passwörter der Session zu verwenden oder zu speichern', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: 'jemand' })
    await h.secrets.set('sess-1', 'password', 'gespeichert-fuer-jemand')
    h.respond.fn = trustAnd('pw', true)
    expect((await h.ssh.connect('c1', 'sess-1', { username: 'tester', auth: 'password' })).ok).toBe(true)
    const pw = h.prompts.find((p) => p.kind === 'password')
    expect(pw?.kind === 'password' && pw.username).toBe('tester')
    expect(pw?.kind === 'password' && pw.canSave).toBe(false)
    expect(await h.secrets.get('sess-1', 'password')).toBe('gespeichert-fuer-jemand')
    h.ssh.disconnect('c1')
  })

  it('one-off connection: requests the password when no key is available and never saves it', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const id = `once:tester@127.0.0.1:${server.port}`
    const h = harness(server.port, { auth: 'agent' }, undefined, { agentUseSystem: false, agentTryDefaultKeys: false }, { id })
    h.respond.fn = trustAnd('pw', true)
    expect((await h.ssh.connect('c1', id)).ok).toBe(true)
    const pw = h.prompts.find((p) => p.kind === 'password')
    expect(pw?.kind === 'password' && pw.canSave).toBe(false)
    expect(await h.secrets.get(id, 'password')).toBeUndefined()
    // No session to save other passwords for, e.g. for sudo
    expect(h.ssh.sessionIdOf('c1')).toBeUndefined()
    h.ssh.disconnect('c1')
  })

  it('verbindet nach dem Trennen beliebig oft erneut (gespeichertes Passwort)', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw', true)
    for (let i = 0; i < 6; i++) {
      const started = Date.now()
      const r = await h.ssh.connect(`c${i}`, 'sess-1')
      expect(r).toEqual({ ok: true, value: undefined })
      expect((await h.ssh.openShell(`c${i}`, `p${i}`, 80, 24, false)).ok).toBe(true)
      expect(Date.now() - started).toBeLessThan(3000)
      h.ssh.disconnect(`c${i}`)
    }
    // Wiederverbinden in derselben Verbindungs-ID (wie „Enter“ im Tab)
    expect((await h.ssh.connect('same', 'sess-1')).ok).toBe(true)
    server.dropAll()
    await waitFor(() => h.statuses.some((s) => s.connId === 'same' && s.status === 'closed'))
    expect((await h.ssh.connect('same', 'sess-1')).ok).toBe(true)
    h.ssh.disconnect('same')
    await waitFor(() => server!.connections() === 0)
  })
})

describe('Auslastung', () => {
  it('liest die Auslastung über die bestehende Verbindung', async () => {
    const { MONITOR_COMMAND, parseStats } = await import('@shared/monitor')
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    await h.ssh.connect('c1', 'sess-1')
    const a = parseStats(await h.ssh.exec('c1', MONITOR_COMMAND), null, 0)
    const b = parseStats(await h.ssh.exec('c1', MONITOR_COMMAND), a.counters, 3000)
    expect(b.stats.cpu).toBeCloseTo(30, 5)
    expect(b.stats.cores).toBe(4)
    expect(b.stats.rxRate).toBe(1000)
    expect(server.connections()).toBe(1)
    h.ssh.disconnect('c1')
    await expect(h.ssh.exec('c1', 'x')).rejects.toThrow('Not connected')
  })
})

// The emulated host needs GNU find and stat, as on Linux servers
describe.skipIf(!hasGnuFind)('Dateibrowser mit sudo', () => {
  async function setup(sudoPassword: string | null) {
    const { SudoFs } = await import('../../src/main/sftp/SudoFs')
    const prot = join(root, 'protected')
    await fs.mkdir(prot)
    await fs.writeFile(join(prot, 'secret.conf'), 'root-only')
    server = await startTestServer({ root, password: 'pw', realPaths: true, protectedPaths: [prot], sudoPassword })
    const h = harness(server.port)
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', 'sess-1')).ok).toBe(true)
    const passwords = new Map<string, string>()
    const sudoFs = new SudoFs((c, cmd) => h.ssh.execStream(c, cmd))
    const sftp = new SftpService({
      getSftp: (c) => h.ssh.getSftp(c),
      onTransfer: () => undefined,
      trash: async () => undefined,
      confirm: async () => true,
      sudoPassword: (c) => passwords.get(c),
      sudoFs
    })
    return { h, sftp, sudoFs, passwords, prot }
  }

  it('meldet „Keine Berechtigung“ und funktioniert nach sudo', async () => {
    const { h, sftp, sudoFs, passwords, prot } = await setup('sudo-pw')
    const denied = await sftp.list('c1', prot)
    expect(!denied.ok && denied.error).toBe('Permission denied.')

    // falsches Passwort → verständliche Meldung
    await expect(sudoFs.validate('c1', 'falsch')).rejects.toThrow('Incorrect sudo password.')
    await sudoFs.validate('c1', 'sudo-pw')
    passwords.set('c1', 'sudo-pw')

    const list = await sftp.list('c1', prot)
    expect(list.ok && list.value.map((e) => [e.name, e.isDir, e.size])).toEqual([['secret.conf', false, 9]])

    // anlegen, umbenennen, Konflikt, löschen
    expect((await sftp.mkdir('c1', join(prot, 'neu'))).ok).toBe(true)
    expect((await sftp.rename('c1', join(prot, 'neu'), join(prot, 'umbenannt'))).ok).toBe(true)
    const conflict = await sftp.rename('c1', join(prot, 'umbenannt'), join(prot, 'secret.conf'))
    expect(!conflict.ok && conflict.error).toContain('already exists')
    expect((await sftp.remove('c1', [join(prot, 'umbenannt')])).ok).toBe(true)
    expect((await fs.readdir(prot)).sort()).toEqual(['secret.conf'])

    // hochladen (über temporäre Datei) und herunterladen
    const local = join(dir, 'upload.txt')
    await fs.writeFile(local, 'neuer inhalt')
    expect(await sftp.upload('c1', [local], prot)).toEqual({ ok: true, value: undefined })
    expect(await fs.readFile(join(prot, 'upload.txt'), 'utf8')).toBe('neuer inhalt')
    expect((await fs.readdir(root)).filter((n) => n.startsWith('.linterm-upload'))).toEqual([]) // aufgeräumt
    const target = join(dir, 'dl')
    await fs.mkdir(target)
    expect((await sftp.download('c1', [join(prot, 'secret.conf')], target)).ok).toBe(true)
    expect(await fs.readFile(join(target, 'secret.conf'), 'utf8')).toBe('root-only')

    // Ordner rekursiv hochladen
    await fs.mkdir(join(dir, 'ordner', 'sub'), { recursive: true })
    await fs.writeFile(join(dir, 'ordner', 'sub', 'a.txt'), 'A')
    expect((await sftp.upload('c1', [join(dir, 'ordner')], prot)).ok).toBe(true)
    expect(await fs.readFile(join(prot, 'ordner', 'sub', 'a.txt'), 'utf8')).toBe('A')
    h.ssh.disconnect('c1')
  })

  it('das Passwort landet nie in Dateien – auch wenn sudo keins verlangt (NOPASSWD)', async () => {
    const { h, sftp, passwords, prot } = await setup(null)
    passwords.set('c1', 'GEHEIMES-PASSWORT')
    const local = join(dir, 'datei.txt')
    await fs.writeFile(local, 'nur dieser inhalt')
    expect((await sftp.upload('c1', [local], prot)).ok).toBe(true)
    expect(await fs.readFile(join(prot, 'datei.txt'), 'utf8')).toBe('nur dieser inhalt')
    const target = join(dir, 'dl2')
    await fs.mkdir(target)
    expect((await sftp.download('c1', [join(prot, 'secret.conf')], target)).ok).toBe(true)
    expect(await fs.readFile(join(target, 'secret.conf'), 'utf8')).toBe('root-only')
    h.ssh.disconnect('c1')
  })
})

describe('shared sessions', () => {
  const SHARED = 'shared:src1:s1'
  const allow =
    (run: boolean): Responder =>
    (req) => {
      if (req.kind === 'hostKey') return { ok: true }
      if (req.kind === 'password') return { ok: true, value: 'pw' }
      if (req.kind === 'startCommand') return run ? { ok: true } : { ok: false }
      return { ok: false }
    }

  it('asks before the start command of a shared session runs, and again after it changed', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const trust = new StartCommandTrust(join(dir, 'trusted_commands.json'))
    const h = harness(server.port, { startCommand: 'echo first' }, undefined, {}, { id: SHARED, startCommands: trust })
    h.respond.fn = allow(true)
    await h.ssh.connect('c1', SHARED)
    await h.ssh.openShell('c1', 'p1', 80, 24, true)
    expect(h.prompts.find((p) => p.kind === 'startCommand')).toEqual({ kind: 'startCommand', host: '127.0.0.1', command: 'echo first', changed: false })
    await waitFor(() => (h.data.get('p1') ?? '').includes('echo first\r\nfirst\r\n'))

    // Allowed once: runs without asking
    h.prompts.length = 0
    await h.ssh.openShell('c1', 'p2', 80, 24, true)
    await waitFor(() => (h.data.get('p2') ?? '').includes('echo first\r\nfirst\r\n'))
    expect(h.prompts.some((p) => p.kind === 'startCommand')).toBe(false)

    // Changed by someone else: asked again, marked as changed
    h.setSession({ startCommand: 'echo second' })
    h.ssh.disconnect('c1')
    await h.ssh.connect('c2', SHARED)
    await h.ssh.openShell('c2', 'p3', 80, 24, true)
    expect(h.prompts.find((p) => p.kind === 'startCommand')).toMatchObject({ command: 'echo second', changed: true })
    h.ssh.disconnect('c2')
  })

  it('opens the shell without the start command when the user does not allow it', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const trust = new StartCommandTrust(join(dir, 'trusted_commands.json'))
    const h = harness(server.port, { startDir: '/tmp', startCommand: 'echo secret-step' }, undefined, {}, { id: SHARED, startCommands: trust })
    h.respond.fn = allow(false)
    await h.ssh.connect('c1', SHARED)
    expect((await h.ssh.openShell('c1', 'p1', 80, 24, true)).ok).toBe(true)
    await waitFor(() => (h.data.get('p1') ?? '').includes(`cd -- '/tmp'\r\n$ `))
    expect(h.data.get('p1')).not.toContain('secret-step')
    expect(await trust.check(SHARED, 'echo secret-step')).toBe('unknown')
    h.ssh.disconnect('c1')
  })

  it('runs the start command of an own session without asking', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { startCommand: 'echo own' })
    h.respond.fn = allow(false)
    await h.ssh.connect('c1', 'sess-1')
    await h.ssh.openShell('c1', 'p1', 80, 24, true)
    await waitFor(() => (h.data.get('p1') ?? '').includes('echo own\r\nown\r\n'))
    expect(h.prompts.some((p) => p.kind === 'startCommand')).toBe(false)
    h.ssh.disconnect('c1')
  })

  it('never sends the saved password of the default credentials to a shared session', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, profiles({ id: 'p1', username: 'tester' }), { id: SHARED })
    await h.secrets.set(credentialSecretId('p1'), 'password', 'pw')
    h.respond.fn = trustAnd('pw')
    expect((await h.ssh.connect('c1', SHARED)).ok).toBe(true)
    // The username still comes from the profile, the password is asked for
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'password'])
    expect(h.prompts[1]).toMatchObject({ username: 'tester' })
    h.ssh.disconnect('c1')
  })

  it('uses the default credentials and runs start commands without asking for a trusted shared file', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const trust = new StartCommandTrust(join(dir, 'trusted_commands.json'))
    const settings = { ...profiles({ id: 'p1', username: 'tester' }), sharedSources: [{ id: 'src1', path: join(dir, 'team.json'), name: '', trusted: true }] }
    const h = harness(server.port, { username: '', startCommand: 'echo trusted' }, undefined, settings, { id: SHARED, startCommands: trust })
    await h.secrets.set(credentialSecretId('p1'), 'password', 'pw')
    h.respond.fn = allow(false)
    expect((await h.ssh.connect('c1', SHARED)).ok).toBe(true)
    await h.ssh.openShell('c1', 'p1', 80, 24, true)
    await waitFor(() => (h.data.get('p1') ?? '').includes('echo trusted\r\ntrusted\r\n'))
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey'])
    h.ssh.disconnect('c1')
  })

  it('treats a shared file as untrusted unless the user trusts it', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const settings = { ...profiles({ id: 'p1', username: 'tester' }), sharedSources: [{ id: 'src1', path: join(dir, 'team.json'), name: '', trusted: false }] }
    const h = harness(server.port, { username: '', startCommand: 'echo untrusted' }, undefined, settings, { id: SHARED })
    await h.secrets.set(credentialSecretId('p1'), 'password', 'pw')
    h.respond.fn = allow(false)
    expect((await h.ssh.connect('c1', SHARED)).ok).toBe(true)
    await h.ssh.openShell('c1', 'p1', 80, 24, true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'password', 'startCommand'])
    h.ssh.disconnect('c1')
  })

  it('saves the password of a session of an untrusted shared file for that session', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { username: '' }, undefined, profiles({ id: 'p1', username: 'tester' }), { id: SHARED })
    h.respond.fn = trustAnd('pw', true)
    expect((await h.ssh.connect('c1', SHARED)).ok).toBe(true)
    expect(h.prompts.map((p) => p.kind)).toEqual(['hostKey', 'password'])
    h.ssh.disconnect('c1')
    expect(await h.secrets.get(SHARED, 'password')).toBe('pw')
    expect(await h.secrets.isSaved(credentialSecretId('p1'), 'password')).toBe(false)

    // The next connection uses the saved password without asking
    h.prompts.length = 0
    expect((await h.ssh.connect('c2', SHARED)).ok).toBe(true)
    expect(h.prompts.some((p) => p.kind === 'password')).toBe(false)
    h.ssh.disconnect('c2')
  })

  it('refuses a key file of a shared session on another computer', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const h = harness(server.port, { auth: 'key', keyPath: '//192.0.2.10/share/id_ed25519' }, undefined, {}, { id: SHARED })
    h.respond.fn = trustAnd('pw')
    const r = await h.ssh.connect('c1', SHARED)
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toContain('on another computer')
    expect(h.prompts.some((p) => p.kind === 'passphrase')).toBe(false)
  })
})

describe('key files', () => {
  it('does not read a key file that is larger than a key can be', async () => {
    server = await startTestServer({ root, password: 'pw' })
    const keyPath = join(dir, 'big-key')
    await fs.writeFile(keyPath, Buffer.alloc(KEY_FILE_MAX_BYTES + 1, 0x41))
    const h = harness(server.port, { auth: 'key', keyPath })
    h.respond.fn = trustAnd('pw')
    const r = await h.ssh.connect('c1', 'sess-1')
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.error).toContain('could not be read')
  })
})
