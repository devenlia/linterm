import { promises as fs } from 'node:fs'
import {
  baseName,
  builtinVars,
  cleanupCommand,
  ENV_FILE,
  envFile,
  interpreterOf,
  LAUNCH_FILE,
  launcherScript,
  MarkerFilter,
  MAX_ACTION_BYTES,
  randomTag,
  runCommand,
  SCRIPT_FILE,
  SecretMasker,
  uploadCommand,
  validateAction,
  WORKDIR_COMMAND,
  WORKDIR_PATTERN,
  type ActionDef,
  missingParamsError,
  runVars
} from '@shared/actions'
import type { PromptRequest, PromptResponse, Result } from '@shared/types'
import { expandHome, type ExecChannel, type ExecInTerminalOptions } from '../ssh/SshManager'
import { t } from '@shared/i18n'

/** Was der Runner von der SSH-Schicht braucht (für Tests austauschbar). */
interface ActionSsh {
  execStream(connId: string, command: string): Promise<ExecChannel>
  execInTerminal(connId: string, paneId: string, cols: number, rows: number, command: string, opts: ExecInTerminalOptions): Promise<Result>
  write(paneId: string, data: string): void
  targetOf(connId: string): { host: string; port: number; name: string; sessionId: string; protocol: string } | undefined
  sessionIdOf(connId: string): string | undefined
}

export interface ActionRunnerDeps {
  ssh: ActionSsh
  /** Rückfrage an die Oberfläche (sudo-Passwort) */
  prompt(connId: string, request: PromptRequest, signal: AbortSignal): Promise<PromptResponse>
  /** Gespeichertes sudo-Passwort (Schlüsselbund) */
  secrets: {
    available(): boolean
    get(sessionId: string): Promise<string | undefined>
    set(sessionId: string, value: string): Promise<void>
    remove(sessionId: string): Promise<void>
  }
  /** sudo-Passwort dieser Verbindung im Speicher (gemeinsam mit dem Dateibrowser) */
  memory: { get(connId: string): string | undefined; set(connId: string, password: string): void; delete(connId: string): void }
  /** Aktion beendet */
  onExit(paneId: string, code: number | null, signal?: string): void
}

export interface RunRequest {
  connId: string
  paneId: string
  cols: number
  rows: number
  action: ActionDef
  params: Record<string, string>
  /** Folder names of the session in the session list (for LINTERM_FOLDER) */
  folder?: readonly string[]
  /** Values of the secret parameters (main process only, never from the action file) */
  secrets?: Record<string, string>
}

interface LocalFile {
  name: string
  data: Buffer
  size: number
}

/** Lokale Dateien einer Aktion prüfen (und mit `read` einlesen). */
export async function readActionFiles(action: ActionDef, read = true): Promise<Result<LocalFile[]>> {
  const invalid = validateAction(action)
  if (invalid) return { ok: false, error: invalid }
  const files: LocalFile[] = []
  let total = 0
  for (const path of action.files) {
    const full = expandHome(path)
    let st
    try {
      st = await fs.stat(full)
    } catch {
      return { ok: false, error: t('The file “{path}” was not found.', { path }) }
    }
    if (!st.isFile()) return { ok: false, error: t('“{path}” is not a file.', { path }) }
    total += st.size
    if (total > MAX_ACTION_BYTES) return { ok: false, error: t('The total file size exceeds the limit of 100 MB.') }
    try {
      files.push({ name: baseName(path), data: read ? await fs.readFile(full) : Buffer.alloc(0), size: st.size })
    } catch (err) {
      return { ok: false, error: t('The file “{path}” could not be read: {msg}', { path, msg: (err as Error).message }) }
    }
  }
  return { ok: true, value: files }
}

/**
 * The attached files and the secret values for a run, or the reason why the action cannot start.
 * `read` = false checks the files without reading their contents.
 */
export async function readRunInput(
  req: { action: ActionDef; params: Record<string, string>; secrets?: Record<string, string> },
  read = true
): Promise<Result<{ files: LocalFile[]; secretValues: string[] }>> {
  const { action } = req
  const files = await readActionFiles(action, read)
  if (!files.ok) return files
  const secretValues: string[] = []
  for (const p of action.params) {
    if (!p.secret) continue
    const v = req.secrets?.[p.name]
    if (v === undefined) return { ok: false, error: t('No value is available for the secret parameter “{name}”. Run the action again from the menu and enter the value.', { name: p.label || p.name }) }
    secretValues.push(v)
  }
  const missing = missingParamsError(action.params, req.params)
  if (missing) return { ok: false, error: missing }
  return { ok: true, value: { files: files.value, secretValues } }
}

/** Kanal laufen lassen, Eingabe schreiben, Ausgabe und Exit-Code sammeln. */
function runChannel(stream: ExecChannel, input: Buffer | null, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        stream.close()
      } catch {
        /* egal */
      }
      reject(new Error(t('Timed out during transfer.')))
    }, timeoutMs)
    stream.on('data', (d: Buffer) => {
      if (stdout.length < 64 * 1024) stdout += d.toString('utf8')
    })
    stream.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += d.toString('utf8')
    })
    stream.on('close', () => {
      clearTimeout(timer)
      resolve({ code: stream.exitCode, stdout, stderr })
    })
    stream.on('error', (e: Error) => {
      clearTimeout(timer)
      reject(e)
    })
    if (input) stream.end(input)
    else stream.end()
  })
}

/** Zeitlimit für eine Übertragung: großzügig, abhängig von der Größe (mind. 30 s, ~ 100 kB/s) */
const uploadTimeout = (bytes: number): number => 30_000 + Math.ceil(bytes / 100)

export class ActionRunner {
  private readonly runs = new Map<string, AbortController>()

  constructor(private readonly deps: ActionRunnerDeps) {}

  /** Laufende Aktion in diesem Bereich abbrechen (Tab geschlossen). */
  cancel(paneId: string): void {
    this.runs.get(paneId)?.abort()
    this.runs.delete(paneId)
  }

  async run(req: RunRequest): Promise<Result> {
    const { connId, paneId, action } = req
    this.cancel(paneId)
    const ctrl = new AbortController()
    this.runs.set(paneId, ctrl)
    const aborted = (): boolean => ctrl.signal.aborted

    const input = await readRunInput(req)
    if (!input.ok) return input
    const { files, secretValues } = input.value
    const target = this.deps.ssh.targetOf(connId)
    if (!target) return { ok: false, error: t('Not connected.') }

    // 1. Arbeitsordner
    let dir: string
    let user: string
    try {
      const r = await runChannel(await this.deps.ssh.execStream(connId, WORKDIR_COMMAND), null, 20_000)
      const [d = '', u = ''] = r.stdout.trim().split('\n').map((l) => l.trim())
      if (r.code !== 0 || !WORKDIR_PATTERN.test(d)) {
        const detail = (r.stderr.trim() || r.stdout.trim()).split('\n').at(-1)?.slice(0, 300)
        if (r.code === 0 && d) {
          return { ok: false, error: t('The temporary folder “{dir}” contains unsupported characters. Check TMPDIR on the host.', { dir: d.slice(0, 200) }) }
        }
        return { ok: false, error: t('Actions require a Linux or Unix host with sh and mktemp.') + (detail ? ` (${detail})` : '') }
      }
      dir = d
      user = u
    } catch (err) {
      return { ok: false, error: t('The working folder could not be created: {msg}', { msg: (err as Error).message }) }
    }
    if (aborted()) return this.discard(connId, dir, t('Cancelled'))

    // 2. Dateien übertragen
    const startedMarker = `[[linterm-started:${randomTag()}]]`
    const sudoMarker = `[[linterm-sudo:${randomTag()}]]`
    const builtins = builtinVars({
      session: target.name,
      sessionId: target.sessionId,
      folder: req.folder ?? [],
      protocol: target.protocol,
      host: target.host,
      port: target.port,
      user,
      action: action.name,
      workdir: dir
    })
    const vars = runVars(action.params, builtins, req.params, req.secrets ?? {})
    const uploads: LocalFile[] = [
      ...files,
      ...[
        { name: SCRIPT_FILE, data: Buffer.from(action.script.replace(/\r\n/g, '\n'), 'utf8') },
        { name: ENV_FILE, data: Buffer.from(envFile(vars), 'utf8') },
        { name: LAUNCH_FILE, data: Buffer.from(launcherScript(interpreterOf(action.script), startedMarker), 'utf8') }
      ].map((f) => ({ ...f, size: f.data.length }))
    ]
    for (const f of uploads) {
      if (aborted()) return this.discard(connId, dir, t('Cancelled'))
      try {
        const stream = await this.deps.ssh.execStream(connId, uploadCommand(dir, f.name))
        const r = await runChannel(stream, f.data, uploadTimeout(f.data.length))
        const written = Number(r.stdout.trim())
        if (r.code !== 0) {
          return this.discard(connId, dir, t('“{name}” could not be transferred: {msg}', { name: f.name, msg: r.stderr.trim() || `code ${r.code ?? '?'}` }))
        }
        if (written !== f.data.length) {
          return this.discard(connId, dir, t('“{name}” was transferred incompletely ({written} of {total} bytes).', { name: f.name, written, total: f.data.length }))
        }
      } catch (err) {
        return this.discard(connId, dir, t('“{name}” could not be transferred: {msg}', { name: f.name, msg: (err as Error).message }))
      }
    }
    if (aborted()) return this.discard(connId, dir, t('Cancelled'))

    // 3. Ausführen (PTY); sudo-Abfrage über Markierung
    const sessionId = this.deps.ssh.sessionIdOf(connId)
    let attempt = 0
    let sent: { password: string; source: 'memory' | 'store' | 'user'; save: boolean } | null = null
    const onSudoPrompt = async (): Promise<void> => {
      attempt++
      // Zweite Abfrage → das zuletzt gesendete Passwort war falsch
      if (sent?.source === 'store' && sessionId) await this.deps.secrets.remove(sessionId).catch(() => undefined)
      if (sent?.source === 'memory') this.deps.memory.delete(connId)
      let password: string | undefined
      let source: 'memory' | 'store' | 'user' = 'user'
      let save = false
      if (attempt === 1) {
        password = this.deps.memory.get(connId)
        source = 'memory'
        if (password === undefined && sessionId && this.deps.secrets.available()) {
          password = await this.deps.secrets.get(sessionId).catch(() => undefined)
          source = 'store'
        }
      }
      if (password === undefined) {
        const r = await this.deps.prompt(
          connId,
          { kind: 'sudo', host: target.host, username: user, canSave: !!sessionId && this.deps.secrets.available(), retry: attempt > 1 },
          ctrl.signal
        )
        if (aborted()) return
        if (!r.ok) {
          // Abbrechen → sudo mit Strg+C beenden
          this.deps.ssh.write(paneId, '\x03')
          sent = null
          return
        }
        password = r.value ?? ''
        source = 'user'
        save = !!r.save
      }
      sent = { password, source, save }
      this.deps.ssh.write(paneId, password + '\n')
    }
    const onStarted = (): void => {
      // Starter läuft → sudo war erfolgreich (oder nicht nötig)
      if (!sent) return
      this.deps.memory.set(connId, sent.password)
      if (sent.save && sessionId) void this.deps.secrets.set(sessionId, sent.password).catch(() => undefined)
      sent = null
    }

    let filter: MarkerFilter | null = null
    let masker: SecretMasker | null = null
    const r = await this.deps.ssh.execInTerminal(connId, paneId, req.cols, req.rows, runCommand(dir, action.sudo ? sudoMarker : null), {
      intercept: (data, emit) => {
        // Markers first (they are random and must not be cut by masking), then secret values
        masker ??= new SecretMasker(secretValues, emit)
        const m = masker
        filter ??= new MarkerFilter(
          {
            [sudoMarker]: () => void onSudoPrompt(),
            [startedMarker]: onStarted
          },
          (text) => m.push(text)
        )
        filter.push(data)
      },
      onExit: (code, signal) => {
        filter?.flush()
        masker?.flush()
        if (this.runs.get(paneId) === ctrl) this.runs.delete(paneId)
        this.deps.onExit(paneId, code, signal)
      }
    })
    if (!r.ok) return this.discard(connId, dir, r.error)
    return r
  }

  /** Arbeitsordner entfernen und Fehler melden. */
  private async discard(connId: string, dir: string, error: string): Promise<Result> {
    try {
      await runChannel(await this.deps.ssh.execStream(connId, cleanupCommand(dir)), null, 10_000)
    } catch {
      /* Verbindung weg – der Ordner liegt in /tmp und ist nur für den Benutzer lesbar */
    }
    return { ok: false, error }
  }
}
