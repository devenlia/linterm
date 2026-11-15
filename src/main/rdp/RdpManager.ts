import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ConnStatusEvent, PromptRequest, PromptResponse, Result, SessionNode } from '@shared/types'
import type { Secrets } from '../store/Secrets'

/**
 * RDP über FreeRDP: LinTerm startet den Client in einem eigenen Fenster,
 * verwaltet Zugangsdaten und zeigt Status/Protokoll im Tab.
 */

export interface RdpClient {
  path: string
  /** Hauptversion (2 oder 3) – die Argumente unterscheiden sich leicht */
  version: 2 | 3
}

const CANDIDATES: { name: string; version: 2 | 3; wayland?: boolean }[] = [
  { name: 'sdl-freerdp3', version: 3, wayland: true },
  { name: 'wlfreerdp3', version: 3, wayland: true },
  { name: 'xfreerdp3', version: 3 },
  { name: 'sdl-freerdp', version: 3, wayland: true },
  { name: 'wlfreerdp', version: 2, wayland: true },
  { name: 'xfreerdp', version: 2 }
]

function which(name: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const p = join(dir, name)
    if (dir && existsSync(p)) return p
  }
  return null
}

/** Installierten FreeRDP-Client finden (unter Wayland native Varianten bevorzugen). */
export function findRdpClient(): RdpClient | null {
  const wayland = !!process.env.WAYLAND_DISPLAY
  const ordered = wayland ? CANDIDATES : [...CANDIDATES.filter((c) => !c.wayland), ...CANDIDATES.filter((c) => c.wayland)]
  for (const c of ordered) {
    const path = which(c.name)
    if (path) return { path, version: c.version }
  }
  return null
}

export function installHint(): string {
  if (process.platform === 'linux') return 'Installiere FreeRDP, z. B. mit „sudo apt install freerdp3-x11“ (Ubuntu/Mint) oder „sudo dnf install freerdp“ (Fedora).'
  if (process.platform === 'darwin') return 'Installiere FreeRDP, z. B. mit „brew install freerdp“.'
  return 'Installiere FreeRDP (wfreerdp) und füge es dem PATH hinzu.'
}

/** Argumente für FreeRDP (ohne Passwort – das kommt über die Standardeingabe). */
export function buildRdpArgs(client: RdpClient, session: SessionNode, username: string): string[] {
  const c = session.config
  const args = [`/v:${c.host}:${c.port}`, `/u:${username}`, `/title:${session.name}`, '/from-stdin']
  if (c.domain?.trim()) args.push(`/d:${c.domain.trim()}`)
  // Zertifikat beim ersten Kontakt merken, danach prüfen (wie bei SSH)
  args.push(client.version === 3 ? '/cert:tofu' : '/cert-tofu')
  if (c.rdpResolution === 'dynamic') args.push('/dynamic-resolution')
  else if (c.rdpResolution === 'fullscreen') args.push('/f')
  else args.push(`/size:${c.rdpResolution}`)
  if (c.rdpClipboard) args.push('+clipboard')
  if (c.rdpShareHome) args.push(`/drive:home,${homedir()}`)
  return args
}

/** FreeRDP-Ausgaben in verständliche Meldungen übersetzen. */
export function describeRdpFailure(log: string, code: number | null): string {
  if (/LOGON_FAILURE|logon failure|AUTHENTICATION_FAILED|STATUS_LOGON_FAILURE|0x0002000[cdf]/i.test(log))
    return 'Anmeldung fehlgeschlagen – Benutzername, Domäne oder Passwort falsch.'
  if (/ACCOUNT_LOCKED|account.*locked/i.test(log)) return 'Das Benutzerkonto ist gesperrt.'
  if (/PASSWORD_EXPIRED|PASSWORD_MUST_CHANGE/i.test(log)) return 'Das Passwort ist abgelaufen und muss geändert werden.'
  if (/certificate.*(changed|mismatch)|HOST KEY.*CHANGED|fingerprint.*mismatch/i.test(log))
    return 'Achtung: Das Zertifikat des Servers hat sich geändert. Verbindung abgebrochen.'
  if (/getaddrinfo|DNS_NAME_NOT_FOUND|unable to resolve/i.test(log)) return 'Host wurde nicht gefunden.'
  if (/ECONNREFUSED|connection refused|CONNECT_TRANSPORT_FAILED|ERRCONNECT_CONNECT_FAILED/i.test(log))
    return 'Verbindung fehlgeschlagen. Ist der Host erreichbar und RDP aktiviert (Port 3389)?'
  if (/TLS_CONNECT_FAILED|SECURITY_NEGO/i.test(log)) return 'Sicherheitsaushandlung fehlgeschlagen (TLS/NLA).'
  if (/DISPLAY|cannot open display|Failed to open display/i.test(log)) return 'FreeRDP konnte kein Fenster öffnen (Anzeige nicht verfügbar).'
  const last = log
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /ERROR|error/i.test(l))
    .at(-1)
  return last ? `RDP-Fehler: ${last.replace(/^\[[^\]]*\]\s*/g, '')}` : `RDP-Client beendet (Code ${code ?? '?'}).`
}

interface Running {
  proc: ChildProcess
  stopped: boolean
}

export class RdpManager {
  private readonly running = new Map<string, Running>()

  constructor(
    private readonly deps: {
      getSession(id: string): Promise<SessionNode | undefined>
      getDefaultUsername(): string
      secrets: Secrets
      status(e: ConnStatusEvent): void
      /** Protokollzeilen in den Tab schreiben */
      log(termId: string, text: string): void
      prompt(connId: string, request: PromptRequest, signal: AbortSignal): Promise<PromptResponse>
      findClient?: () => RdpClient | null
    }
  ) {}

  async start(connId: string, sessionId: string, termId: string, retry = false): Promise<Result> {
    if (this.running.has(connId)) return { ok: true, value: undefined }
    const fail = (error: string): Result => {
      this.deps.status({ connId, status: 'error', message: error })
      return { ok: false, error }
    }
    const session = await this.deps.getSession(sessionId)
    if (!session) return fail('Die Session existiert nicht mehr.')
    const client = (this.deps.findClient ?? findRdpClient)()
    if (!client) return fail(`Kein RDP-Programm (FreeRDP) gefunden. ${installHint()}`)

    this.deps.status({ connId, status: 'connecting' })
    const ctrl = new AbortController()
    let username = session.config.username.trim() || this.deps.getDefaultUsername().trim()
    if (!username) {
      const r = await this.deps.prompt(connId, { kind: 'username', host: session.config.host }, ctrl.signal)
      if (!r.ok || !r.value?.trim()) return fail('Abgebrochen')
      username = r.value.trim()
    }
    let password = retry ? undefined : await this.deps.secrets.get(session.id, 'password')
    const fromStore = password !== undefined
    if (password === undefined) {
      const r = await this.deps.prompt(
        connId,
        { kind: 'password', host: session.config.host, username, canSave: this.deps.secrets.info().available, retry },
        ctrl.signal
      )
      if (!r.ok) return fail('Abgebrochen')
      password = r.value ?? ''
      if (r.save) await this.deps.secrets.set(session.id, 'password', password).catch(() => undefined)
    }

    const args = buildRdpArgs(client, session, username)
    this.deps.log(termId, `Starte ${client.path.split('/').pop()} (eigenes Fenster) …`)
    let proc: ChildProcess
    try {
      proc = spawn(client.path, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } })
    } catch (err) {
      return fail(`RDP-Client konnte nicht gestartet werden: ${(err as Error).message}`)
    }
    const run: Running = { proc, stopped: false }
    this.running.set(connId, run)
    let log = ''
    const onOut = (d: Buffer): void => {
      const text = d.toString('utf8')
      if (log.length < 64 * 1024) log += text
      for (const line of text.split('\n')) if (line.trim()) this.deps.log(termId, line.trim())
    }
    proc.stdout?.on('data', onOut)
    proc.stderr?.on('data', onOut)
    // Passwort nur über die Standardeingabe (erscheint nicht in der Prozessliste)
    proc.stdin?.on('error', () => undefined)
    proc.stdin?.end(password + '\n')

    return new Promise<Result>((resolve) => {
      let settled = false
      // Läuft der Client nach kurzer Zeit noch, gilt die Sitzung als gestartet
      const readyTimer = setTimeout(() => {
        if (settled) return
        settled = true
        this.deps.status({ connId, status: 'ready' })
        resolve({ ok: true, value: undefined })
      }, 2500)
      proc.on('error', (err) => {
        clearTimeout(readyTimer)
        this.running.delete(connId)
        const msg = `RDP-Client konnte nicht gestartet werden: ${err.message}`
        if (!settled) {
          settled = true
          resolve(fail(msg))
        }
      })
      proc.on('exit', (code) => {
        clearTimeout(readyTimer)
        this.running.delete(connId)
        if (run.stopped) return
        const ok = code === 0
        const message = ok ? 'RDP-Sitzung beendet.' : describeRdpFailure(log, code)
        // Gespeichertes Passwort war falsch → vergessen, beim nächsten Mal fragen
        if (/Anmeldung fehlgeschlagen/.test(message) && fromStore) void this.deps.secrets.remove(session.id, 'password')
        if (!settled) {
          // Schon in den ersten Sekunden beendet (z. B. Fenster sofort geschlossen) → als Ergebnis melden
          settled = true
          resolve(fail(message))
        } else {
          this.deps.status({ connId, status: ok ? 'closed' : 'error', message })
        }
      })
    })
  }

  stop(connId: string): void {
    const run = this.running.get(connId)
    if (!run) return
    run.stopped = true
    this.running.delete(connId)
    try {
      run.proc.kill('SIGTERM')
    } catch {
      /* schon beendet */
    }
  }

  stopAll(): void {
    for (const id of [...this.running.keys()]) this.stop(id)
  }
}
