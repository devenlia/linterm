import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import {
  Client,
  utils,
  type AnyAuthMethod,
  type AuthenticationType,
  type ClientChannel,
  type ConnectConfig,
  type HostVerifier,
  type Prompt,
  type SFTPWrapper
} from 'ssh2'
import type {
  ConnectOverride,
  ConnStage,
  ConnStageEvent,
  ConnStatus,
  ConnStatusEvent,
  Protocol,
  PromptRequest,
  PromptResponse,
  Result,
  SessionNode,
  Settings
} from '@shared/types'
import { agentKeySecretId, credentialSecretId, defaultKeySecretId, isNetworkPath, KEY_FILE_MAX_BYTES, resolveLogin } from '@shared/types'
import type { Secrets } from '../store/Secrets'
import type { StartCommandTrust } from '../store/StartCommandTrust'
import { isUntrustedShared } from '@shared/sharedSessions'
import { isOneOffId } from '@shared/oneOff'
import { defaultKeyPaths, resolveAgentSocket } from './agent'
import { fingerprint, keyType, verifyHostKey, type HostKeyStore } from './KnownHosts'
import type { OpenSocket } from '../net/connectTcp'
import { connectTimedOut, ConnectionError, failure, hostNotFound, notReachable, notResponding } from '../net/connectionError'
import { t } from '@shared/i18n'
import { errorFields, type LogFields } from '@shared/appLog'
import { logger, type Logger } from '../log/AppLog'
import { posixQuote } from '@shared/shellQuote'

export interface SshEvents {
  status(e: ConnStatusEvent): void
  /** Fortschritt beim Verbindungsaufbau */
  stage?(e: ConnStageEvent): void
  data(paneId: string, data: string): void
  shellClosed(paneId: string): void
  /** Rückfrage an die Oberfläche. Wird `signal` abgebrochen, muss der Dialog verschwinden. */
  prompt(connId: string, request: PromptRequest, signal: AbortSignal): Promise<PromptResponse>
}

interface Shell {
  paneId: string
  stream: ClientChannel
  buffer: string
  flushScheduled: boolean
}

/** exec-Kanal mit mitgeschriebenem Exit-Code (gültig ab dem Ereignis 'close') */
export type ExecChannel = ClientChannel & { exitCode: number | null; exitSignal?: string }

/** Befehl in einem Terminal ausführen (Aktionen) */
export interface ExecInTerminalOptions {
  /** Ausgabe vor der Anzeige filtern (`emit` gibt Text ans Terminal weiter) */
  intercept?: (data: string, emit: (text: string) => void) => void
  /** Befehl beendet (Exit-Code; null bei Signal) – statt `shellClosed` */
  onExit?: (code: number | null, signal?: string) => void
}

interface Connection {
  id: string
  sessionId: string
  status: ConnStatus
  client: Client | null
  shells: Map<string, Shell>
  sftp: Promise<SFTPWrapper> | null
  /** Vom Benutzer beendet (Tab geschlossen) – keine Fehlermeldungen mehr senden. */
  cancelled: boolean
  /** Ends the attempt while another way to the server (`openSocket`) is being opened */
  opening?: AbortController
  /** Ends the attempt that is running; a server that does not answer would keep it open */
  abort?: () => void
  connecting: Promise<Result> | null
  session: SessionNode | null
  override: ConnectOverride | undefined
  /** Wie weit der Aufbau gekommen ist (für genauere Fehlermeldungen) */
  stage: 'none' | 'tcp' | 'handshake'
  /** Offene Rückfragen (zum Abbrechen) */
  asks: Set<AbortController>
  timer: HandshakeTimer | null
  /** Username of the login, also of a failed one */
  username?: string
  /** Start of the connection attempt and time of the successful login (0 = not yet), for the application log */
  startedAt: number
  readyAt: number
}

const sshLog = logger('ssh')

const MAX_AUTH_ATTEMPTS = 3
const HANDSHAKE_TIMEOUT_MS = 20_000

/**
 * Zeitlimit für den Verbindungsaufbau, das pausiert, solange der Benutzer
 * einen Dialog (Host-Schlüssel, Passwort …) vor sich hat.
 */
class HandshakeTimer {
  private handle: NodeJS.Timeout | null = null
  private paused = 0
  private stopped = false

  constructor(
    private readonly ms: number,
    private readonly onTimeout: () => void
  ) {
    this.arm()
  }

  private arm(): void {
    if (this.stopped) return
    this.handle = setTimeout(() => {
      this.stopped = true
      this.onTimeout()
    }, this.ms)
  }

  pause(): void {
    if (this.paused++ === 0 && this.handle) {
      clearTimeout(this.handle)
      this.handle = null
    }
  }

  resume(): void {
    if (this.paused > 0 && --this.paused === 0) this.arm()
  }

  stop(): void {
    this.stopped = true
    if (this.handle) clearTimeout(this.handle)
    this.handle = null
  }
}

/** Error of ssh2 with the part of the protocol it comes from (`level`, e.g. client-socket) */
function sshErrorFields(err: unknown): LogFields {
  const level = (err as { level?: unknown } | null)?.level
  return { ...errorFields(err), ...(typeof level === 'string' ? { level } : {}) }
}

export function expandHome(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return homedir() + p.slice(1)
  return p
}

/** Explains a technical error in a short message with tips */
export function explainError(err: unknown, host?: string, port?: number): ConnectionError {
  if (err instanceof ConnectionError) return err
  const e = err as NodeJS.ErrnoException & { level?: string }
  const where = host ? address(host, port) : t('server')
  const reset = (): ConnectionError => new ConnectionError(t('The connection was reset by the server.'), [throttlingTip()])
  if (e?.level === 'client-authentication') return new ConnectionError(t('Login failed. Check the username and credentials.'))
  if (e?.level === 'client-timeout') return connectTimedOut(where)
  switch (e?.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return hostNotFound(host ?? '')
    case 'ECONNREFUSED':
      return new ConnectionError(t('Connection to {where} was refused.', { where }), [
        t('Verify that an SSH server is running on port {port}.', { port: port ?? 22 }),
        t('A firewall may be rejecting the connection.')
      ])
    case 'ETIMEDOUT':
      return connectTimedOut(where)
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return notReachable(where)
    case 'ECONNRESET':
      return reset()
  }
  const msg = e?.message ?? String(err)
  if (/getaddrinfo|lookup/i.test(msg) && /ENOTFOUND|EAI_AGAIN/.test(msg)) return hostNotFound(host ?? '')
  if (/timed out while waiting for handshake/i.test(msg)) return connectTimedOut(where)
  if (/host denied|verification failed/i.test(msg)) return new ConnectionError(t('Host key was not accepted. Connection aborted.'))
  if (/keepalive timeout/i.test(msg)) return new ConnectionError(t('The server stopped responding (keepalive timeout).'))
  if (/handshake failed|no matching/i.test(msg)) {
    return new ConnectionError(t('Encryption negotiation failed.'), [
      t('The server may only support encryption methods that are no longer considered secure.'),
      t('Message of the SSH library: {msg}', { msg })
    ])
  }
  return new ConnectionError(msg)
}

export function describeError(err: unknown, host?: string, port?: number): string {
  return explainError(err, host, port).message
}

const address = (host: string, port?: number): string => `${host}${port && port !== 22 ? ':' + port : ''}`

const throttlingTip = (): string => t('The server may be throttling connections after failed logins (for example, OpenSSH “PerSourcePenalties”).')

function explainTimeout(stage: Connection['stage'], host: string, port: number): ConnectionError {
  const where = address(host, port)
  if (stage === 'none') return notResponding(where)
  if (stage === 'tcp') {
    return new ConnectionError(t('{where} did not respond as an SSH server.', { where }), [t('Verify that an SSH server is running on port {port}.', { port }), throttlingTip()])
  }
  return new ConnectionError(t('Timed out logging in to {where}.', { where }))
}

export class SshManager {
  private readonly conns = new Map<string, Connection>()
  /** paneId → connId */
  private readonly paneConn = new Map<string, string>()

  constructor(
    private readonly deps: {
      getSession(id: string): Promise<SessionNode | undefined>
      getSettings(): Settings
      secrets: Secrets
      knownHosts: HostKeyStore
      /** Where connection steps and ends are logged (tests pass their own) */
      log?: Logger
      events: SshEvents
      /** Zeitlimit für den Verbindungsaufbau (ohne Zeit in Dialogen). */
      handshakeTimeoutMs?: number
      /** Start commands of shared sessions that the user allowed; without it, the user is asked every time */
      startCommands?: Pick<StartCommandTrust, 'check' | 'trust'>
      /** Another way to the server than a direct connection */
      openSocket?: OpenSocket
    }
  ) {}

  /* ---------------------------------------------------------------- */
  /* Verbinden                                                        */
  /* ---------------------------------------------------------------- */

  connect(connId: string, sessionId: string, override?: ConnectOverride): Promise<Result> {
    const existing = this.conns.get(connId)
    if (existing) {
      if (existing.connecting) return existing.connecting
      if (existing.status === 'ready') return Promise.resolve({ ok: true, value: undefined })
      // Alte, getrennte Verbindung aufräumen.
      this.teardown(existing)
    }
    const conn: Connection = {
      id: connId,
      sessionId,
      status: 'idle',
      client: null,
      shells: new Map(),
      sftp: null,
      cancelled: false,
      connecting: null,
      session: null,
      override,
      stage: 'none',
      asks: new Set(),
      timer: null,
      startedAt: Date.now(),
      readyAt: 0
    }
    this.conns.set(connId, conn)
    conn.connecting = this.doConnect(conn).finally(() => {
      conn.connecting = null
    })
    return conn.connecting
  }

  private setStatus(conn: Connection, status: ConnStatus, message?: string): void {
    conn.status = status
    if (conn.cancelled) return
    this.deps.events.status({ connId: conn.id, status, message })
  }

  private async doConnect(conn: Connection): Promise<Result> {
    this.setStatus(conn, 'connecting')
    const session = await this.deps.getSession(conn.sessionId)
    if (!session) {
      this.setStatus(conn, 'error', t('The session no longer exists.'))
      return { ok: false, error: t('The session no longer exists.') }
    }
    // „Verbinden als …“: einmalige Abweichung, die Session selbst bleibt unverändert
    const ov = conn.override
    const overridden = !!ov && (ov.username !== undefined || ov.auth !== undefined || ov.keyPath !== undefined)
    const oneOff = isOneOffId(session.id)
    const ephemeral = overridden || oneOff
    const effective: SessionNode = overridden
      ? {
          ...session,
          config: {
            ...session.config,
            ...(ov!.username !== undefined ? { username: ov!.username } : {}),
            ...(ov!.auth !== undefined ? { auth: ov!.auth } : {}),
            ...(ov!.keyPath !== undefined ? { keyPath: ov!.keyPath } : {})
          }
        }
      : session
    conn.session = effective
    const cfg = effective.config
    const settings = this.deps.getSettings()
    // No silent fallback to the local username: if none is known, it is requested.
    // "Connect as …" with its own username never uses a credential profile.
    const login = resolveLogin(settings, ov?.username !== undefined ? { ...cfg, credential: undefined } : cfg)
    const username = login.username
    let agentPlan: AgentPlan = { socket: null, keys: [] }
    if (cfg.auth === 'agent') {
      const socket = settings.agentUseSystem ? (await resolveAgentSocket(settings)).socket : null
      const keys = settings.agentKeys.map((k) => ({ path: expandHome(k.path), secretId: agentKeySecretId(k.id) }))
      if (settings.agentTryDefaultKeys) {
        for (const path of defaultKeyPaths()) {
          if (keys.some((k) => k.path === path)) continue
          if (await fs.stat(path).then((s) => s.isFile(), () => false)) keys.push({ path, secretId: defaultKeySecretId(path) })
        }
      }
      agentPlan = { socket, keys }
    }
    // The saved password of a credential profile goes only to the user's own sessions and to trusted shared files: the
    // host of a shared session is set by everyone who can write its file, so for untrusted files the password is asked
    // for (and can be saved for that session)
    const untrustedShared = isUntrustedShared(session.id, settings.sharedSources)
    const profileSecret = login.profile && !untrustedShared ? credentialSecretId(login.profile.id) : null
    const auth = new AuthFlow(this, conn, effective, username, agentPlan, ephemeral, profileSecret, untrustedShared, oneOff)

    try {
      if (cfg.auth === 'agent' && !oneOff && !agentPlan.socket && agentPlan.keys.length === 0) {
        throw new Error(
          t('No SSH agent was found and no keys are available. Add keys under Settings › SSH.')
        )
      }
      await this.attempt(conn, auth, {
        host: cfg.host,
        port: cfg.port,
        username,
        // Eigenes Zeitlimit (pausiert während Dialogen), siehe HandshakeTimer.
        readyTimeout: 0,
        keepaliveInterval: cfg.keepaliveSec > 0 ? cfg.keepaliveSec * 1000 : 0,
        keepaliveCountMax: 3,
        hostVerifier: this.makeHostVerifier(conn, cfg.host, cfg.port) as HostVerifier,
        authHandler: (authsLeft, partialSuccess, next) => {
          const done = next as (m: AnyAuthMethod | false) => void
          auth.next(authsLeft, partialSuccess).then(done, (err: unknown) => {
            auth.failure ??= explainError(err)
            done(false)
          })
        }
      })

      if (conn.cancelled) {
        conn.client?.end()
        return { ok: false, error: t('Cancelled') }
      }
      await auth.persist()
      conn.username = auth.user
      conn.readyAt = Date.now()
      this.logStage(conn, 'ready')
      this.setStatus(conn, 'ready')
      return { ok: true, value: undefined }
    } catch (err) {
      this.log.debug('Connection attempt ended', { connId: conn.id, stage: conn.stage, durationMs: Date.now() - conn.startedAt, ...sshErrorFields(err) })
      this.cancelAsks(conn)
      try {
        conn.client?.destroy()
      } catch {
        /* egal */
      }
      conn.client = null
      conn.username = auth.user
      const isAuth = (err as { level?: string }).level === 'client-authentication'
      let error: ConnectionError
      if (auth.cancelled || conn.cancelled) error = new ConnectionError(t('Cancelled'))
      else if (isAuth && auth.failure) error = auth.failure
      else if ((err as { closedDuringPrompt?: boolean }).closedDuringPrompt)
        error = new ConnectionError(t('The server closed the connection during login.'), [t('The login time limit of the server may have been exceeded.')])
      else if ((err as { level?: string }).level === 'client-timeout') error = explainTimeout(conn.stage, cfg.host, cfg.port)
      else if (isAuth && auth.agentRefused)
        error = new ConnectionError(t('The SSH agent refused to sign and no other key was accepted.'), [t('The key may be locked in the agent.')])
      else error = explainError(err, cfg.host, cfg.port)
      if (!conn.cancelled) this.setStatus(conn, 'error', error.message)
      return failure(error)
    }
  }

  /**
   * Lädt einen privaten Schlüssel und fragt bei Bedarf nach der Passphrase.
   * `secretId`: unter dieser ID liegt die Passphrase im Schlüsselbund.
   * Gibt null zurück, wenn der Benutzer abbricht.
   */
  async loadPrivateKey(
    conn: Connection,
    keyPath: string,
    secretId: string
  ): Promise<{ key: Buffer; passphrase?: string; save: { secretId: string; value: string } | null } | null> {
    if (!keyPath) throw new Error(t('No key file is set for this session.'))
    let key: Buffer
    try {
      const path = expandHome(keyPath)
      const st = await fs.stat(path)
      if (!st.isFile() || st.size > KEY_FILE_MAX_BYTES) throw new Error('not a key file')
      key = await fs.readFile(path)
    } catch {
      throw new Error(t('The key file “{path}” could not be read.', { path: keyPath }))
    }
    const plain = utils.parseKey(key)
    if (!(plain instanceof Error)) return { key, save: null }
    if (!/encrypted|passphrase/i.test(plain.message)) {
      throw new Error(t('Invalid key file: {msg}', { msg: plain.message }))
    }
    // Verschlüsselter Schlüssel → Passphrase.
    const saved = await this.deps.secrets.get(secretId, 'passphrase')
    if (saved !== undefined && !(utils.parseKey(key, saved) instanceof Error)) {
      return { key, passphrase: saved, save: null }
    }
    if (saved !== undefined) await this.deps.secrets.remove(secretId, 'passphrase')
    for (let i = 0; i < MAX_AUTH_ATTEMPTS; i++) {
      const res = await this.ask(conn, {
        kind: 'passphrase',
        keyPath,
        canSave: this.deps.secrets.info().available,
        retry: i > 0
      })
      if (!res.ok) return null
      const pass = res.value ?? ''
      if (!(utils.parseKey(key, pass) instanceof Error)) {
        return { key, passphrase: pass, save: res.save ? { secretId, value: pass } : null }
      }
    }
    throw new Error(t('Incorrect passphrase.'))
  }

  private get log(): Logger {
    return this.deps.log ?? sshLog
  }

  /** Progress of a connection attempt with the time since its start (debug level) */
  logStage(conn: Connection, stage: string, fields: LogFields = {}): void {
    this.log.debug('Connection stage', { connId: conn.id, stage, durationMs: Date.now() - conn.startedAt, ...fields })
  }

  /** Number of established connections */
  get openCount(): number {
    let n = 0
    for (const conn of this.conns.values()) if (conn.status === 'ready') n++
    return n
  }

  stage(conn: Connection, stage: ConnStage, detail?: string): void {
    if (!conn.cancelled) this.deps.events.stage?.({ connId: conn.id, stage, detail })
  }

  private attempt(conn: Connection, auth: AuthFlow, config: ConnectConfig): Promise<void> {
    if (conn.cancelled) return Promise.reject(new Error(t('Cancelled')))
    return new Promise((resolve, reject) => {
      const client = new Client()
      conn.client = client
      let settled = false
      const fail = (err: unknown): void => {
        if (settled) return
        settled = true
        conn.timer?.stop()
        conn.timer = null
        conn.opening?.abort()
        reject(err)
      }
      conn.abort = () => {
        if (settled) return
        fail(new Error(t('Cancelled')))
        client.destroy()
      }

      conn.timer = new HandshakeTimer(this.deps.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS, () => {
        const err = Object.assign(new Error('Timed out while waiting for handshake'), { level: 'client-timeout' })
        fail(err)
        client.destroy()
      })

      client.on('connect', () => {
        conn.stage = 'tcp'
        this.stage(conn, 'tcp')
        this.logStage(conn, 'tcp')
      })
      client.on('handshake', (negotiated) => {
        conn.stage = 'handshake'
        this.stage(conn, 'handshake')
        // Some names have a suffix such as @openssh.com
        const plain = (name: string): string => name.replace(/@.*$/, '')
        this.logStage(conn, 'handshake', { kex: plain(negotiated.kex), keyType: plain(negotiated.serverHostKey), cipher: plain(negotiated.cs.cipher) })
      })
      client.on('ready', () => {
        if (settled) return
        settled = true
        conn.timer?.stop()
        conn.timer = null
        resolve()
      })
      client.on('error', (err) => {
        // Agent verweigert eine Signatur: ssh2 probiert selbstständig weiter → kein Abbruch.
        if ((err as { level?: string }).level === 'agent') {
          auth.agentRefused = true
          this.stage(conn, 'agentRefused', err.message)
          this.logStage(conn, 'agentRefused', errorFields(err))
          return
        }
        if (!settled) return fail(err)
        if (conn.client === client && conn.status === 'ready') {
          this.connectionLost(conn, describeError(err, config.host, config.port), 'error', err)
        }
      })
      // The server ended the connection in an orderly way; without it, only the socket closed
      let serverEnded = false
      client.on('end', () => {
        serverEnded = true
      })
      client.on('close', () => {
        if (!settled) {
          const err = Object.assign(new Error(t('The connection was closed while it was being established.')), {
            closedDuringPrompt: conn.asks.size > 0
          })
          return fail(err)
        }
        if (conn.client === client && conn.status === 'ready') {
          this.connectionLost(conn, t('Disconnected.'), serverEnded ? 'server' : 'lost')
        }
      })

      const { openSocket } = this.deps
      if (!openSocket) {
        try {
          client.connect(config)
        } catch (err) {
          fail(err)
        }
        return
      }
      const opening = (conn.opening = new AbortController())
      openSocket({ protocol: 'ssh', host: config.host ?? '', port: config.port ?? 22 }, opening.signal).then((sock) => {
        // Cancelled or timed out meanwhile
        if (settled || conn.cancelled || conn.client !== client) {
          sock.destroy()
          return fail(new Error(t('Cancelled')))
        }
        try {
          client.connect({ ...config, sock })
        } catch (err) {
          sock.destroy()
          fail(err)
        }
      }, fail)
    })
  }

  private makeHostVerifier(conn: Connection, host: string, port: number) {
    return (key: Buffer, verify: (valid: boolean) => void): void => {
      const client = conn.client
      // Reading and writing the known hosts file is local work, not a silent server:
      // the handshake time limit waits for it like for a dialog
      const timer = conn.timer
      timer?.pause()
      const answer = (valid: boolean): void => {
        timer?.resume()
        // The connection may have ended meanwhile (cancelled, time limit, server gone);
        // ssh2 throws when a verification arrives for a closed connection
        if (conn.cancelled || conn.client !== client) return
        try {
          verify(valid)
        } catch {
          // Harmless: the connection closed between the check above and the answer
        }
      }
      void (async () => {
        try {
          const presented = { protocol: 'ssh', host, port, description: keyType(key), fingerprint: fingerprint(key) } as const
          answer(await verifyHostKey(this.deps.knownHosts, presented, (request) => this.ask(conn, request)))
        } catch {
          answer(false)
        }
      })()
    }
  }

  /* ---------------------------------------------------------------- */
  /* Rückfragen an die Oberfläche                                     */
  /* ---------------------------------------------------------------- */

  async ask(conn: Connection, request: PromptRequest): Promise<PromptResponse> {
    if (conn.cancelled) return { ok: false }
    const ctrl = new AbortController()
    conn.asks.add(ctrl)
    conn.timer?.pause()
    try {
      return await new Promise<PromptResponse>((resolve) => {
        ctrl.signal.addEventListener('abort', () => resolve({ ok: false }), { once: true })
        this.deps.events.prompt(conn.id, request, ctrl.signal).then(resolve, () => resolve({ ok: false }))
      })
    } finally {
      conn.asks.delete(ctrl)
      conn.timer?.resume()
    }
  }

  private cancelAsks(conn: Connection): void {
    for (const ctrl of [...conn.asks]) ctrl.abort()
    conn.asks.clear()
  }

  get secrets(): Secrets {
    return this.deps.secrets
  }

  /* ---------------------------------------------------------------- */
  /* Verbindungsabbruch / Trennen                                     */
  /* ---------------------------------------------------------------- */

  private logEnd(conn: Connection, reason: 'server' | 'lost' | 'error' | 'app', err?: unknown): void {
    const target = this.targetOf(conn.id)
    this.log.info('Connection ended', {
      connId: conn.id,
      host: target?.host ?? null,
      port: target?.port ?? null,
      reason,
      ...(err === undefined ? {} : sshErrorFields(err)),
      durationMs: Date.now() - conn.readyAt
    })
  }

  private connectionLost(conn: Connection, message: string, reason: 'server' | 'lost' | 'error', err?: unknown): void {
    if (conn.status !== 'ready') return
    this.logEnd(conn, reason, err)
    conn.client = null
    conn.sftp = null
    for (const shell of conn.shells.values()) this.paneConn.delete(shell.paneId)
    conn.shells.clear()
    this.setStatus(conn, 'closed', message)
  }

  private teardown(conn: Connection): void {
    if (conn.status === 'ready') this.logEnd(conn, 'app')
    conn.cancelled = true
    this.cancelAsks(conn)
    conn.timer?.stop()
    conn.opening?.abort()
    conn.abort?.()
    for (const shell of conn.shells.values()) {
      this.paneConn.delete(shell.paneId)
      try {
        shell.stream.close()
      } catch {
        /* egal */
      }
    }
    conn.shells.clear()
    try {
      conn.client?.end()
    } catch {
      /* egal */
    }
    conn.client = null
    conn.sftp = null
    this.conns.delete(conn.id)
  }

  disconnect(connId: string): void {
    const conn = this.conns.get(connId)
    if (conn) this.teardown(conn)
  }

  disconnectAll(): void {
    for (const conn of [...this.conns.values()]) this.teardown(conn)
  }

  /* ---------------------------------------------------------------- */
  /* Shells                                                           */
  /* ---------------------------------------------------------------- */

  async openShell(connId: string, paneId: string, cols: number, rows: number, runStartup: boolean): Promise<Result> {
    const before = this.conns.get(connId)
    const runCommand = runStartup && before?.status === 'ready' && !before.shells.has(paneId) ? await this.startCommandAllowed(before) : false
    return this.openTerminal(connId, paneId, cols, rows, null, {}, (stream, conn) => {
      if (runStartup && conn.session) {
        const { startDir, startCommand } = conn.session.config
        const lines: string[] = []
        if (startDir?.trim()) lines.push(`cd -- ${shellQuote(startDir.trim())}`)
        if (runCommand && startCommand?.trim()) lines.push(startCommand.trim())
        if (lines.length) stream.write(lines.join(' && ') + '\r')
      }
    })
  }

  /**
   * Whether the start command of the session may run. Everyone who can write a shared session file can change
   * the start command of its sessions, so for untrusted shared files the user confirms it before the first run and
   * after every change. Commands of the user's own sessions and of trusted shared files run as configured.
   */
  private async startCommandAllowed(conn: Connection): Promise<boolean> {
    const command = conn.session?.config.startCommand?.trim()
    if (!conn.session || !command) return true
    if (!isUntrustedShared(conn.sessionId, this.deps.getSettings().sharedSources)) return true
    const trust = this.deps.startCommands
    const state = trust ? await trust.check(conn.sessionId, command).catch(() => 'unknown' as const) : 'unknown'
    if (state === 'trusted') return true
    const res = await this.ask(conn, { kind: 'startCommand', host: conn.session.config.host, command, changed: state === 'changed' })
    if (!res.ok) return false
    await trust?.trust(conn.sessionId, command).catch(() => undefined)
    return true
  }

  /** Befehl in einem Terminal (PTY) ausführen – Ein-/Ausgabe wie bei einer Shell. */
  execInTerminal(connId: string, paneId: string, cols: number, rows: number, command: string, opts: ExecInTerminalOptions): Promise<Result> {
    return this.openTerminal(connId, paneId, cols, rows, command, opts)
  }

  private openTerminal(
    connId: string,
    paneId: string,
    cols: number,
    rows: number,
    command: string | null,
    opts: ExecInTerminalOptions,
    onOpen?: (stream: ClientChannel, conn: Connection) => void
  ): Promise<Result> {
    const conn = this.conns.get(connId)
    if (!conn || conn.status !== 'ready' || !conn.client) {
      return Promise.resolve({ ok: false, error: t('Not connected.') })
    }
    const existing = conn.shells.get(paneId)
    if (existing) {
      if (command === null) return Promise.resolve({ ok: true, value: undefined })
      // Neuer Befehl im selben Bereich: alten Kanal schließen
      this.closeShell(paneId)
    }
    const client = conn.client
    const pty = { term: 'xterm-256color', cols: clampDim(cols, 80), rows: clampDim(rows, 24), width: 0, height: 0 }
    return new Promise((resolve) => {
      const ready = (err: Error | undefined, stream: ClientChannel): void => {
        if (err) {
          resolve({ ok: false, error: (command === null ? t('The shell could not be started: {msg}', { msg: err.message }) : t('The command could not be started: {msg}', { msg: err.message })) })
          return
        }
        if (conn.cancelled || conn.client !== client) {
          stream.close()
          resolve({ ok: false, error: t('Not connected.') })
          return
        }
        const shell: Shell = { paneId, stream, buffer: '', flushScheduled: false }
        conn.shells.set(paneId, shell)
        this.paneConn.set(paneId, connId)

        const out = new StringDecoder('utf8')
        const errOut = new StringDecoder('utf8')
        const emit = (text: string): void => this.push(shell, text)
        const deliver = (text: string): void => {
          if (!text) return
          if (opts.intercept) opts.intercept(text, emit)
          else emit(text)
        }
        let exitCode: number | null = null
        let exitSignal: string | undefined
        stream.on('exit', (code: number | null, signal?: string) => {
          exitCode = typeof code === 'number' ? code : null
          exitSignal = signal ?? undefined
        })
        stream.on('data', (chunk: Buffer) => deliver(out.write(chunk)))
        stream.stderr.on('data', (chunk: Buffer) => deliver(errOut.write(chunk)))
        stream.on('close', () => {
          deliver(out.end() + errOut.end())
          if (conn.shells.get(paneId) !== shell) return
          conn.shells.delete(paneId)
          this.paneConn.delete(paneId)
          // Kurz warten: Bricht gerade die ganze Verbindung ab, meldet das der Status.
          setTimeout(() => {
            if (conn.status !== 'ready' || conn.cancelled) return
            if (opts.onExit) opts.onExit(exitCode, exitSignal)
            else this.deps.events.shellClosed(paneId)
          }, 150)
        })
        onOpen?.(stream, conn)
        resolve({ ok: true, value: undefined })
      }
      try {
        if (command === null) client.shell(pty, ready)
        else client.exec(command, { pty }, ready)
      } catch (err) {
        resolve({ ok: false, error: describeError(err) })
      }
    })
  }

  private push(shell: Shell, data: string): void {
    if (!data) return
    shell.buffer += data
    if (shell.flushScheduled) return
    shell.flushScheduled = true
    setImmediate(() => {
      shell.flushScheduled = false
      const chunk = shell.buffer
      shell.buffer = ''
      if (chunk) this.deps.events.data(shell.paneId, chunk)
    })
  }

  private shellFor(paneId: string): Shell | undefined {
    const connId = this.paneConn.get(paneId)
    if (!connId) return undefined
    return this.conns.get(connId)?.shells.get(paneId)
  }

  write(paneId: string, data: string): void {
    const shell = this.shellFor(paneId)
    if (shell && shell.stream.writable) shell.stream.write(data)
  }

  resize(paneId: string, cols: number, rows: number): void {
    const shell = this.shellFor(paneId)
    if (shell) shell.stream.setWindow(clampDim(rows, 24), clampDim(cols, 80), 0, 0)
  }

  closeShell(paneId: string): void {
    const connId = this.paneConn.get(paneId)
    const conn = connId ? this.conns.get(connId) : undefined
    const shell = conn?.shells.get(paneId)
    if (!conn || !shell) return
    conn.shells.delete(paneId)
    this.paneConn.delete(paneId)
    try {
      shell.stream.close()
    } catch {
      /* egal */
    }
  }

  /* ---------------------------------------------------------------- */
  /* Befehle (z. B. für die Auslastungsanzeige)                       */
  /* ---------------------------------------------------------------- */

  /** Connection of an open terminal pane (shell, action or editor) */
  connIdOfPane(paneId: string): string | undefined {
    return this.paneConn.get(paneId)
  }

  /** Session einer Verbindung (für gespeicherte Geheimnisse); undefined bei „Verbinden als …“ and for one-off connections. */
  sessionIdOf(connId: string): string | undefined {
    const conn = this.conns.get(connId)
    if (!conn || conn.override || isOneOffId(conn.sessionId)) return undefined
    return conn.sessionId
  }

  /** Session, target and login of a connection (for session logs) */
  logTargetOf(connId: string): { session: SessionNode; host: string; port: number; username: string } | undefined {
    const conn = this.conns.get(connId)
    if (!conn?.session || conn.status !== 'ready') return undefined
    return { session: conn.session, host: conn.session.config.host, port: conn.session.config.port, username: conn.username ?? '' }
  }

  /** Ziel einer Verbindung (für Aktionen) */
  targetOf(connId: string): { host: string; port: number; name: string; sessionId: string; protocol: Protocol; username: string } | undefined {
    const conn = this.conns.get(connId)
    if (!conn?.session) return undefined
    const { host, port, protocol } = conn.session.config
    return { host, port, name: conn.session.name, sessionId: conn.sessionId, protocol, username: conn.username ?? '' }
  }

  /**
   * Startet einen Befehl und liefert den Kanal (für Ein-/Ausgabe als Datenstrom).
   * Der Exit-Code wird sofort mitgeschrieben (`exitCode`): Endet der Befehl sehr schnell, kann er
   * eintreffen, bevor der Aufrufer seine Listener angehängt hat – dann ginge er sonst verloren.
   */
  execStream(connId: string, command: string): Promise<ExecChannel> {
    const conn = this.conns.get(connId)
    if (!conn || conn.status !== 'ready' || !conn.client) return Promise.reject(new Error(t('Not connected.')))
    const client = conn.client
    return new Promise((resolve, reject) => {
      try {
        client.exec(command, (err, stream) => {
          if (err) return reject(err)
          const ch = stream as ExecChannel
          ch.exitCode = null
          stream.on('exit', (code: number | null, signal?: string) => {
            ch.exitCode = typeof code === 'number' ? code : null
            ch.exitSignal = signal ?? undefined
          })
          resolve(ch)
        })
      } catch (err) {
        reject(err as Error)
      }
    })
  }

  /** Führt einen Befehl auf der bestehenden Verbindung aus (kein Terminal). */
  exec(connId: string, command: string, timeoutMs = 8000): Promise<string> {
    const conn = this.conns.get(connId)
    if (!conn || conn.status !== 'ready' || !conn.client) return Promise.reject(new Error(t('Not connected.')))
    const client = conn.client
    return new Promise((resolve, reject) => {
      let out = ''
      let done = false
      const finish = (err: Error | null): void => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve(out)
      }
      const timer = setTimeout(() => finish(new Error(t('Timed out'))), timeoutMs)
      try {
        client.exec(command, (err, stream) => {
          if (err) return finish(err)
          stream.on('data', (d: Buffer) => {
            if (out.length < 256 * 1024) out += d.toString('utf8')
          })
          stream.stderr.on('data', () => undefined)
          stream.on('close', () => finish(null))
          stream.on('error', (e: Error) => finish(e))
        })
      } catch (err) {
        finish(err as Error)
      }
    })
  }

  /* ---------------------------------------------------------------- */
  /* SFTP                                                             */
  /* ---------------------------------------------------------------- */

  getSftp(connId: string): Promise<SFTPWrapper> {
    const conn = this.conns.get(connId)
    if (!conn || conn.status !== 'ready' || !conn.client) {
      return Promise.reject(new Error(t('Not connected.')))
    }
    if (conn.sftp) return conn.sftp
    const client = conn.client
    const promise = new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((err, sftp) => {
        if (err) {
          reject(new Error(t('SFTP is not available on this server: {msg}', { msg: err.message })))
          return
        }
        sftp.on('close', () => {
          if (conn.sftp === promise) conn.sftp = null
        })
        resolve(sftp)
      })
    })
    conn.sftp = promise
    promise.catch(() => {
      if (conn.sftp === promise) conn.sftp = null
    })
    return promise
  }
}

/* ------------------------------------------------------------------ */
/* Anmeldeablauf                                                       */
/* ------------------------------------------------------------------ */

interface AgentPlan {
  /** Socket des System-Agents (null = keiner) */
  socket: string | null
  /** Von LinTerm verwaltete Schlüssel */
  keys: { path: string; secretId: string }[]
}

/**
 * Steuert die Anmeldung Schritt für Schritt (über ssh2s authHandler).
 * Rückfragen kommen dadurch erst, NACHDEM der Server erreicht und der Host geprüft wurde.
 */
class AuthFlow {
  cancelled = false
  agentRefused = false
  failure: ConnectionError | null = null
  private primaryTried = false
  private pwAttempts = 0
  private kbdAttempts = 0
  private lastPassword: string | undefined
  private lastFromStore = false
  /** Number of saved password sources (session, profile) already tried */
  private storedTried = 0
  private kbdUsedPassword = false
  private agentKeyIndex = 0
  private agentKeyErrors: string[] = []
  private readonly saves: { secretId: string; kind: 'password' | 'passphrase'; value: string }[] = []

  constructor(
    private readonly mgr: SshManager,
    private readonly conn: Connection,
    private readonly session: SessionNode,
    private username: string,
    private readonly agent: AgentPlan,
    /** „Verbinden als …“: keine gespeicherten Passwörter der Session verwenden oder speichern */
    private readonly ephemeral = false,
    /** Saved password of the credential profile the login comes from; tried after the session's own one */
    private readonly profileSecretId: string | null = null,
    /** Session of a shared file the user does not trust: key files on other computers are refused */
    private readonly untrustedShared = false,
    /** One-off connection without a selected login method: after the keys, the password is requested */
    private readonly passwordAfterKeys = false
  ) {}

  /** Username used for the login (may have been asked for) */
  get user(): string {
    return this.username
  }

  async next(authsLeft: AuthenticationType[] | null, partialSuccess: boolean | null): Promise<AnyAuthMethod | false> {
    if (this.cancelled || this.conn.cancelled) return false
    if (!this.username) {
      const res = await this.mgr.ask(this.conn, { kind: 'username', host: this.session.config.host })
      const name = res.ok ? (res.value ?? '').trim() : ''
      if (!name) {
        this.cancelled = true
        return false
      }
      this.username = name
    }
    this.mgr.stage(this.conn, 'auth', this.session.config.auth)
    // `methods`: what the server still accepts, unknown before the first attempt
    this.mgr.logStage(this.conn, 'auth', { method: this.session.config.auth, methods: authsLeft?.join('+') ?? null })
    const left = authsLeft ?? null
    const method = this.session.config.auth

    // Zusätzlicher Faktor (z. B. 2FA-Code) nach Teilerfolg
    if (partialSuccess && left?.includes('keyboard-interactive') && this.kbdAttempts < MAX_AUTH_ATTEMPTS) {
      return this.keyboardInteractive()
    }

    if (method === 'password') {
      if (left === null || left.includes('password')) return this.password()
      if (left.includes('keyboard-interactive') && this.kbdAttempts < MAX_AUTH_ATTEMPTS) return this.keyboardInteractive()
      this.failure ??= new ConnectionError(t('The server does not allow password login.'))
      return false
    }

    if (method === 'key') {
      if (!this.primaryTried && (left === null || left.includes('publickey'))) {
        this.primaryTried = true
        const keyPath = this.session.config.keyPath?.trim() ?? ''
        // An untrusted shared file must not make LinTerm open a file on another computer (Windows would sign in there)
        if (this.untrustedShared && isNetworkPath(keyPath)) {
          this.failure = new ConnectionError(t('The key file of this shared session is on another computer.'), [
            t('Copy the key to this computer and connect with “Connect as …”, or trust the shared session file under Settings › Shared sessions.')
          ])
          return false
        }
        const loaded = await this.mgr.loadPrivateKey(
          this.conn,
          keyPath,
          this.ephemeral ? defaultKeySecretId(expandHome(keyPath)) : this.session.id
        )
        if (!loaded) {
          this.cancelled = true
          return false
        }
        if (loaded.save) this.saves.push({ ...loaded.save, kind: 'passphrase' })
        return { type: 'publickey', username: this.username, key: loaded.key, passphrase: loaded.passphrase }
      }
      this.failure ??= new ConnectionError(this.primaryTried ? t('The server did not accept the key.') : t('The server does not allow key login.'))
      return false
    }

    // Agent: zuerst System-Agent, dann die in LinTerm hinterlegten Schlüssel
    const publickeyAllowed = left === null || left.includes('publickey')
    if (!this.primaryTried && publickeyAllowed && this.agent.socket) {
      this.primaryTried = true
      return { type: 'agent', username: this.username, agent: this.agent.socket }
    }
    this.primaryTried = true
    while (publickeyAllowed && this.agentKeyIndex < this.agent.keys.length) {
      const k = this.agent.keys[this.agentKeyIndex++]!
      try {
        const loaded = await this.mgr.loadPrivateKey(this.conn, k.path, k.secretId)
        if (!loaded) {
          this.cancelled = true
          return false
        }
        if (loaded.save) this.saves.push({ ...loaded.save, kind: 'passphrase' })
        return { type: 'publickey', username: this.username, key: loaded.key, passphrase: loaded.passphrase }
      } catch (err) {
        // Kaputte/fehlende Datei → nächsten Schlüssel probieren
        this.agentKeyErrors.push((err as Error).message)
      }
    }
    if (this.passwordAfterKeys) {
      if (left === null || left.includes('password')) return this.password()
      if (left.includes('keyboard-interactive') && this.kbdAttempts < MAX_AUTH_ATTEMPTS) return this.keyboardInteractive()
    }
    const refusedTips = this.agentRefused ? [t('The system agent refused to sign. The key may be locked in the agent.')] : []
    this.failure ??=
      this.agentKeyErrors.length > 0 && !this.agent.socket && this.agentKeyErrors.length === this.agent.keys.length
        ? new ConnectionError(this.agentKeyErrors.join('\n'))
        : new ConnectionError(t('The server did not accept any of the available keys (SSH agent, LinTerm, ~/.ssh).'), refusedTips)
    return false
  }

  private async password(): Promise<AnyAuthMethod | false> {
    if (this.pwAttempts >= MAX_AUTH_ATTEMPTS) {
      this.failure = new ConnectionError(t('Login failed. Check the username and password.'))
      return false
    }
    const pw = await this.obtainPassword(this.pwAttempts > 0)
    if (pw === undefined) return false
    this.pwAttempts++
    return { type: 'password', username: this.username, password: pw }
  }

  /** Gespeichertes Passwort (beim ersten Versuch) oder Benutzer fragen. */
  private async obtainPassword(retry: boolean): Promise<string | undefined> {
    const { secrets } = this.mgr
    if (retry && this.lastFromStore) {
      // A rejected password of the session itself is forgotten; one of a profile stays (other hosts may accept it)
      await secrets.remove(this.session.id, 'password')
      this.lastFromStore = false
    }
    if (!this.ephemeral) {
      const sources = [this.session.id, this.profileSecretId].filter((id): id is string => !!id)
      while (this.storedTried < sources.length) {
        const id = sources[this.storedTried++]!
        const saved = await secrets.get(id, 'password')
        if (saved === undefined || saved === this.lastPassword) continue
        this.lastFromStore = id === this.session.id
        this.lastPassword = saved
        return saved
      }
    }
    const res = await this.mgr.ask(this.conn, {
      kind: 'password',
      host: this.session.config.host,
      username: this.username,
      canSave: secrets.info().available && !this.ephemeral,
      retry
    })
    if (!res.ok) {
      this.cancelled = true
      return undefined
    }
    const pw = res.value ?? ''
    this.lastPassword = pw
    // Nur das zuletzt eingegebene Passwort speichern
    for (let i = this.saves.length - 1; i >= 0; i--) if (this.saves[i]!.kind === 'password') this.saves.splice(i, 1)
    if (res.save && !this.ephemeral) this.saves.push({ secretId: this.session.id, kind: 'password', value: pw })
    return pw
  }

  private keyboardInteractive(): AnyAuthMethod {
    this.kbdAttempts++
    return {
      type: 'keyboard-interactive',
      username: this.username,
      prompt: (name: string, instructions: string, _lang: string, prompts: Prompt[], finish: (answers: string[]) => void) => {
        this.answerPrompts(name, instructions, prompts).then(
          (answers) => finish(answers),
          () => finish([])
        )
      }
    }
  }

  private async answerPrompts(name: string, instructions: string, prompts: Prompt[]): Promise<string[]> {
    if (prompts.length === 0) return []
    const only = prompts.length === 1 ? prompts[0]! : null
    // PAM fragt das Passwort oft per keyboard-interactive ab.
    if (only && !only.echo && /pass/i.test(only.prompt) && this.session.config.auth === 'password') {
      if (this.lastPassword !== undefined && !this.kbdUsedPassword) {
        this.kbdUsedPassword = true
        return [this.lastPassword]
      }
      const pw = await this.obtainPassword(this.kbdUsedPassword)
      this.kbdUsedPassword = true
      return pw === undefined ? [] : [pw]
    }
    const res = await this.mgr.ask(this.conn, {
      kind: 'keyboardInteractive',
      host: this.session.config.host,
      name,
      instructions,
      prompts: prompts.map((p) => ({ prompt: p.prompt, echo: !!p.echo }))
    })
    if (!res.ok) {
      this.cancelled = true
      return []
    }
    return res.values ?? []
  }

  /** Nach erfolgreicher Anmeldung: gewünschtes Speichern ausführen. */
  async persist(): Promise<void> {
    for (const s of this.saves) {
      await this.mgr.secrets.set(s.secretId, s.kind, s.value).catch(() => undefined)
    }
  }
}

function clampDim(n: number, fallback: number): number {
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(Math.floor(n), 1000)
}

export function shellQuote(s: string): string {
  // ~ am Anfang erhalten, damit "~/projekte" funktioniert.
  if (s === '~') return '~'
  if (s.startsWith('~/')) return '~/' + shellQuote(s.slice(2))
  return posixQuote(s)
}
