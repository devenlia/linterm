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
  PromptRequest,
  PromptResponse,
  Result,
  SessionNode,
  Settings
} from '@shared/types'
import { agentKeySecretId, defaultKeySecretId } from '@shared/types'
import type { Secrets } from '../store/Secrets'
import { defaultKeyPaths, resolveAgentSocket } from './agent'
import { fingerprint, keyType, type KnownHosts } from './KnownHosts'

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
  connecting: Promise<Result> | null
  session: SessionNode | null
  override: ConnectOverride | undefined
  /** Wie weit der Aufbau gekommen ist (für genauere Fehlermeldungen) */
  stage: 'none' | 'tcp' | 'handshake'
  /** Offene Rückfragen (zum Abbrechen) */
  asks: Set<AbortController>
  timer: HandshakeTimer | null
}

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

export function expandHome(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return homedir() + p.slice(1)
  return p
}

/** Übersetzt technische Fehler in verständliche Meldungen. */
export function describeError(err: unknown, host?: string, port?: number): string {
  const e = err as NodeJS.ErrnoException & { level?: string }
  const where = host ? `${host}${port && port !== 22 ? ':' + port : ''}` : 'Server'
  if (e?.level === 'client-authentication') return 'Anmeldung fehlgeschlagen – Benutzername oder Zugangsdaten falsch.'
  if (e?.level === 'client-timeout') return `Zeitüberschreitung beim Verbinden mit ${where}.`
  switch (e?.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `Host „${host ?? ''}“ wurde nicht gefunden.`
    case 'ECONNREFUSED':
      return `Verbindung zu ${where} abgelehnt. Läuft dort ein SSH-Server auf Port ${port ?? 22}?`
    case 'ETIMEDOUT':
      return `Zeitüberschreitung beim Verbinden mit ${where}.`
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return `${where} ist nicht erreichbar.`
    case 'ECONNRESET':
      return 'Die Verbindung wurde vom Server zurückgesetzt.'
  }
  const msg = e?.message ?? String(err)
  if (/getaddrinfo|lookup/i.test(msg) && /ENOTFOUND|EAI_AGAIN/.test(msg)) return `Host „${host ?? ''}“ wurde nicht gefunden.`
  if (/timed out while waiting for handshake/i.test(msg)) return `Zeitüberschreitung beim Verbinden mit ${where}.`
  if (/host denied|verification failed/i.test(msg)) return 'Host-Schlüssel wurde nicht akzeptiert. Verbindung abgebrochen.'
  if (/keepalive timeout/i.test(msg)) return 'Der Server antwortet nicht mehr (Keepalive-Timeout).'
  if (/handshake failed|no matching/i.test(msg)) return `Verschlüsselungs-Aushandlung fehlgeschlagen: ${msg}`
  return msg
}

function timeoutMessage(stage: Connection['stage'], host: string, port: number): string {
  const where = `${host}${port !== 22 ? ':' + port : ''}`
  if (stage === 'none')
    return `${where} antwortet nicht (keine Netzwerkverbindung möglich). Manche Server sperren eine IP nach mehreren fehlgeschlagenen Anmeldungen für einige Minuten (z. B. fail2ban).`
  if (stage === 'tcp')
    return `${where} hat die Verbindung angenommen, aber nicht als SSH-Server geantwortet. Möglicherweise drosselt der Server nach fehlgeschlagenen Anmeldungen (z. B. OpenSSH „PerSourcePenalties“).`
  return `Zeitüberschreitung bei der Anmeldung an ${where}.`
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
      knownHosts: KnownHosts
      events: SshEvents
      /** Zeitlimit für den Verbindungsaufbau (ohne Zeit in Dialogen). */
      handshakeTimeoutMs?: number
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
      timer: null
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
      this.setStatus(conn, 'error', 'Die Session existiert nicht mehr.')
      return { ok: false, error: 'Die Session existiert nicht mehr.' }
    }
    // „Verbinden als …“: einmalige Abweichung, die Session selbst bleibt unverändert
    const ov = conn.override
    const ephemeral = !!ov && (ov.username !== undefined || ov.auth !== undefined || ov.keyPath !== undefined)
    const effective: SessionNode = ephemeral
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
    // Kein stiller Rückgriff auf den lokalen Benutzernamen – fehlt er, wird gefragt.
    const username = cfg.username.trim() || settings.defaultUsername.trim()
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
    const auth = new AuthFlow(this, conn, effective, username, agentPlan, ephemeral)

    try {
      if (cfg.auth === 'agent' && !agentPlan.socket && agentPlan.keys.length === 0) {
        throw new Error(
          'Kein SSH-Agent gefunden und keine Schlüssel vorhanden. Unter Einstellungen › SSH & Schlüssel kannst du Schlüssel hinterlegen.'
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
            auth.failure ??= describeError(err)
            done(false)
          })
        }
      })

      if (conn.cancelled) {
        conn.client?.end()
        return { ok: false, error: 'Abgebrochen' }
      }
      await auth.persist()
      this.setStatus(conn, 'ready')
      return { ok: true, value: undefined }
    } catch (err) {
      this.cancelAsks(conn)
      try {
        conn.client?.destroy()
      } catch {
        /* egal */
      }
      conn.client = null
      const isAuth = (err as { level?: string }).level === 'client-authentication'
      let message: string
      if (auth.cancelled || conn.cancelled) message = 'Abgebrochen'
      else if (isAuth && auth.failure) message = auth.failure
      else if ((err as { closedDuringPrompt?: boolean }).closedDuringPrompt)
        message = 'Der Server hat die Verbindung während der Anmeldung beendet (Zeitlimit des Servers überschritten?).'
      else if ((err as { level?: string }).level === 'client-timeout') message = timeoutMessage(conn.stage, cfg.host, cfg.port)
      else if (isAuth && auth.agentRefused)
        message = 'Der SSH-Agent hat die Signatur verweigert (Schlüssel im Agent gesperrt?) und kein anderer Schlüssel wurde akzeptiert.'
      else message = describeError(err, cfg.host, cfg.port)
      if (!conn.cancelled) this.setStatus(conn, 'error', message)
      return { ok: false, error: message }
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
    if (!keyPath) throw new Error('Für diese Session ist keine Schlüsseldatei angegeben.')
    let key: Buffer
    try {
      key = await fs.readFile(expandHome(keyPath))
    } catch {
      throw new Error(`Schlüsseldatei „${keyPath}“ konnte nicht gelesen werden.`)
    }
    const plain = utils.parseKey(key)
    if (!(plain instanceof Error)) return { key, save: null }
    if (!/encrypted|passphrase/i.test(plain.message)) {
      throw new Error(`Schlüsseldatei ist ungültig: ${plain.message}`)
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
    throw new Error('Passphrase falsch.')
  }

  stage(conn: Connection, stage: ConnStage, detail?: string): void {
    if (!conn.cancelled) this.deps.events.stage?.({ connId: conn.id, stage, detail })
  }

  private attempt(conn: Connection, auth: AuthFlow, config: ConnectConfig): Promise<void> {
    if (conn.cancelled) return Promise.reject(new Error('Abgebrochen'))
    return new Promise((resolve, reject) => {
      const client = new Client()
      conn.client = client
      let settled = false
      const fail = (err: unknown): void => {
        if (settled) return
        settled = true
        conn.timer?.stop()
        conn.timer = null
        reject(err)
      }

      conn.timer = new HandshakeTimer(this.deps.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS, () => {
        const err = Object.assign(new Error('Timed out while waiting for handshake'), { level: 'client-timeout' })
        fail(err)
        client.destroy()
      })

      client.on('connect', () => {
        conn.stage = 'tcp'
        this.stage(conn, 'tcp')
      })
      client.on('handshake', () => {
        conn.stage = 'handshake'
        this.stage(conn, 'handshake')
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
          return
        }
        if (!settled) return fail(err)
        if (conn.client === client && conn.status === 'ready') {
          this.connectionLost(conn, describeError(err, config.host, config.port))
        }
      })
      client.on('close', () => {
        if (!settled) {
          const err = Object.assign(new Error('Verbindung wurde während des Aufbaus geschlossen.'), {
            closedDuringPrompt: conn.asks.size > 0
          })
          return fail(err)
        }
        if (conn.client === client && conn.status === 'ready') {
          this.connectionLost(conn, 'Verbindung getrennt.')
        }
      })

      try {
        client.connect(config)
      } catch (err) {
        fail(err)
      }
    })
  }

  private makeHostVerifier(conn: Connection, host: string, port: number) {
    return (key: Buffer, verify: (valid: boolean) => void): void => {
      const fp = fingerprint(key)
      const type = keyType(key)
      void (async () => {
        try {
          const known = await this.deps.knownHosts.get(host, port)
          if (known && known.fingerprint === fp) return verify(true)
          const res = await this.ask(conn, {
            kind: 'hostKey',
            host,
            port,
            keyType: type,
            fingerprint: fp,
            previousFingerprint: known?.fingerprint
          })
          if (!res.ok) return verify(false)
          await this.deps.knownHosts.trust(host, port, type, fp)
          verify(true)
        } catch {
          verify(false)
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

  private connectionLost(conn: Connection, message: string): void {
    if (conn.status !== 'ready') return
    conn.client = null
    conn.sftp = null
    for (const shell of conn.shells.values()) this.paneConn.delete(shell.paneId)
    conn.shells.clear()
    this.setStatus(conn, 'closed', message)
  }

  private teardown(conn: Connection): void {
    conn.cancelled = true
    this.cancelAsks(conn)
    conn.timer?.stop()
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

  openShell(connId: string, paneId: string, cols: number, rows: number, runStartup: boolean): Promise<Result> {
    return this.openTerminal(connId, paneId, cols, rows, null, {}, (stream, conn) => {
      if (runStartup && conn.session) {
        const { startDir, startCommand } = conn.session.config
        const lines: string[] = []
        if (startDir?.trim()) lines.push(`cd -- ${shellQuote(startDir.trim())}`)
        if (startCommand?.trim()) lines.push(startCommand.trim())
        if (lines.length) stream.write(lines.join(' && ') + '\r')
      }
    })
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
      return Promise.resolve({ ok: false, error: 'Nicht verbunden.' })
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
          resolve({ ok: false, error: `${command === null ? 'Shell' : 'Befehl'} konnte nicht gestartet werden: ${err.message}` })
          return
        }
        if (conn.cancelled || conn.client !== client) {
          stream.close()
          resolve({ ok: false, error: 'Nicht verbunden.' })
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

  /** Session einer Verbindung (für gespeicherte Geheimnisse); undefined bei „Verbinden als …“. */
  sessionIdOf(connId: string): string | undefined {
    const conn = this.conns.get(connId)
    if (!conn || conn.override) return undefined
    return conn.sessionId
  }

  /** Ziel einer Verbindung (für Aktionen) */
  targetOf(connId: string): { host: string; port: number; name: string } | undefined {
    const conn = this.conns.get(connId)
    if (!conn?.session) return undefined
    return { host: conn.session.config.host, port: conn.session.config.port, name: conn.session.name }
  }

  /**
   * Startet einen Befehl und liefert den Kanal (für Ein-/Ausgabe als Datenstrom).
   * Der Exit-Code wird sofort mitgeschrieben (`exitCode`): Endet der Befehl sehr schnell, kann er
   * eintreffen, bevor der Aufrufer seine Listener angehängt hat – dann ginge er sonst verloren.
   */
  execStream(connId: string, command: string): Promise<ExecChannel> {
    const conn = this.conns.get(connId)
    if (!conn || conn.status !== 'ready' || !conn.client) return Promise.reject(new Error('Nicht verbunden.'))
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
    if (!conn || conn.status !== 'ready' || !conn.client) return Promise.reject(new Error('Nicht verbunden.'))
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
      const timer = setTimeout(() => finish(new Error('Zeitüberschreitung')), timeoutMs)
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
      return Promise.reject(new Error('Nicht verbunden.'))
    }
    if (conn.sftp) return conn.sftp
    const client = conn.client
    const promise = new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((err, sftp) => {
        if (err) {
          reject(new Error(`SFTP ist auf diesem Server nicht verfügbar: ${err.message}`))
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
  failure: string | null = null
  private primaryTried = false
  private pwAttempts = 0
  private kbdAttempts = 0
  private lastPassword: string | undefined
  private lastFromStore = false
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
    private readonly ephemeral = false
  ) {}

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
    const left = authsLeft ?? null
    const method = this.session.config.auth

    // Zusätzlicher Faktor (z. B. 2FA-Code) nach Teilerfolg
    if (partialSuccess && left?.includes('keyboard-interactive') && this.kbdAttempts < MAX_AUTH_ATTEMPTS) {
      return this.keyboardInteractive()
    }

    if (method === 'password') {
      if (left === null || left.includes('password')) return this.password()
      if (left.includes('keyboard-interactive') && this.kbdAttempts < MAX_AUTH_ATTEMPTS) return this.keyboardInteractive()
      this.failure ??= 'Der Server erlaubt keine Anmeldung per Passwort.'
      return false
    }

    if (method === 'key') {
      if (!this.primaryTried && (left === null || left.includes('publickey'))) {
        this.primaryTried = true
        const keyPath = this.session.config.keyPath?.trim() ?? ''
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
      this.failure ??= this.primaryTried
        ? 'Der Server hat den Schlüssel nicht akzeptiert.'
        : 'Der Server erlaubt keine Anmeldung per Schlüssel.'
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
    const refusedHint = this.agentRefused ? ' Der System-Agent hat die Signatur verweigert (Schlüssel dort gesperrt?).' : ''
    this.failure ??=
      this.agentKeyErrors.length > 0 && !this.agent.socket && this.agentKeyErrors.length === this.agent.keys.length
        ? this.agentKeyErrors.join('\n')
        : 'Keiner der Schlüssel (SSH-Agent / LinTerm / ~/.ssh) wurde vom Server akzeptiert.' + refusedHint
    return false
  }

  private async password(): Promise<AnyAuthMethod | false> {
    if (this.pwAttempts >= MAX_AUTH_ATTEMPTS) {
      this.failure = 'Anmeldung fehlgeschlagen – Benutzername oder Passwort falsch.'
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
    if (!retry && this.lastPassword === undefined && !this.ephemeral) {
      const saved = await secrets.get(this.session.id, 'password')
      if (saved !== undefined) {
        this.lastFromStore = true
        this.lastPassword = saved
        return saved
      }
    }
    if (retry && this.lastFromStore) {
      await secrets.remove(this.session.id, 'password')
      this.lastFromStore = false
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
  return `'${s.replace(/'/g, `'\\''`)}'`
}
