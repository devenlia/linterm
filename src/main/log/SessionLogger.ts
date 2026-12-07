import { promises as fs, type WriteStream } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import type { Settings } from '@shared/types'
import {
  formatLogTimestamp,
  logFilePath,
  numberedFileName,
  PlainTextConverter,
  type LogFileVars
} from '@shared/sessionLog'
import { t } from '@shared/i18n'

/** What a log is about (for the file name and the first line of the log). */
export interface LogTarget extends LogFileVars {
  /** SSH connection of the terminal; undefined for local terminals */
  connId?: string
}

/** Output kept in memory while the file is opened or the disk is slower than the output. */
export const MAX_PENDING_BYTES = 4 * 1024 * 1024
const MAX_NUMBERED_FILES = 1000

type LogSettings = Pick<
  Settings,
  'sessionLogDir' | 'sessionLogFileName' | 'sessionLogFormat' | 'sessionLogTimestamps' | 'sessionLogMaxSizeMb'
>

/**
 * Opens a new file below `dir` without overwriting an existing one: "name.log", "name-2.log", …
 * Files are readable only by the user (0600); folders created here only by the user (0700).
 */
export async function openNewLogFile(
  dir: string,
  parts: string[],
  firstNumber = 1
): Promise<{ path: string; number: number; file: fs.FileHandle }> {
  const root = resolve(dir)
  const name = parts[parts.length - 1]!
  const folder = resolve(root, ...parts.slice(0, -1))
  // The parts are sanitized already; this keeps the file inside the folder in any case.
  if (folder !== root && !folder.startsWith(root + sep)) throw new Error(t('The log file name leads outside the log folder.'))
  await fs.mkdir(folder, { recursive: true, mode: 0o700 })
  for (let n = firstNumber; n < firstNumber + MAX_NUMBERED_FILES; n++) {
    const path = join(folder, numberedFileName(name, n))
    try {
      // 'wx' fails for existing files and links, so nothing is overwritten or followed
      return { path, number: n, file: await fs.open(path, 'wx', 0o600) }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error(t('Too many log files with the same name exist in {dir}.', { dir: folder }))
}

/** One log file (and its continuation files when the size limit is reached). */
class SessionLog {
  private stream: WriteStream | null = null
  private opening: Promise<void> | null = null
  private pending: string[] = []
  private pendingBytes = 0
  private droppedBytes = 0
  private bytes = 0
  private part = 1
  private parts: string[] = []
  private failed = false
  private headerWritten = false
  private closed = false
  private readonly converter: PlainTextConverter | null
  path = ''

  constructor(
    private readonly dir: string,
    private readonly settings: LogSettings,
    private readonly target: LogTarget,
    private readonly onError: (message: string) => void
  ) {
    this.converter = settings.sessionLogFormat === 'text' ? new PlainTextConverter(settings.sessionLogTimestamps) : null
  }

  start(now: Date): void {
    this.parts = logFilePath(this.settings.sessionLogFileName, this.target, now)
    this.beginOpen(now)
  }

  private beginOpen(now: Date): void {
    const opening = this.openFile(now)
    this.opening = opening
    void opening.finally(() => {
      if (this.opening === opening) this.opening = null
    })
  }

  write(data: string): void {
    if (this.failed || this.closed) return
    const text = this.converter ? this.converter.push(data) : data
    if (text) this.out(text)
  }

  /** Ends the log; resolves when everything is on disk. */
  close(): Promise<void> {
    if (this.closed) return Promise.resolve()
    if (this.converter) {
      const rest = this.converter.flush()
      if (rest) this.out(rest)
      this.out(`=== Session log ended at ${formatLogTimestamp(new Date())} ===\n`)
    }
    this.closed = true
    return this.finish()
  }

  private async finish(): Promise<void> {
    // Opening a file can start the next one (size limit), so wait until none is being opened
    while (this.opening) await this.opening
    const s = this.stream
    this.stream = null
    if (!s || s.destroyed) return
    await new Promise<void>((done) => s.end(() => done()))
  }

  private header(now: Date): string {
    if (!this.converter) return ''
    const { session, user, host, port } = this.target
    const where = `${user ? `${user}@` : ''}${host}${port ? `:${port}` : ''}`
    return `=== LinTerm session log: ${session} (${where}), started at ${formatLogTimestamp(now)} ===\n`
  }

  private async openFile(now: Date): Promise<void> {
    try {
      const { path, number, file } = await openNewLogFile(this.dir, this.parts, this.part)
      this.path = path
      // The next file continues after the number that was actually free
      this.part = number
      const stream = file.createWriteStream({ encoding: 'utf8' })
      stream.on('error', (err) => this.fail(err))
      this.stream = stream
      this.bytes = 0
      const head = this.headerWritten ? '' : this.header(now)
      this.headerWritten = true
      const queued = this.pending
      this.pending = []
      this.pendingBytes = 0
      if (head) this.emit(head)
      for (const text of queued) {
        // The size limit can start the next file while the queue is written
        if (this.stream) this.emit(text)
        else this.queue(text)
      }
    } catch (err) {
      this.fail(err)
    }
  }

  private out(text: string): void {
    if (this.failed) return
    if (!this.stream) {
      this.queue(text)
      return
    }
    // The disk does not keep up: drop output instead of using more and more memory
    if (this.stream.writableLength > MAX_PENDING_BYTES) {
      this.droppedBytes += Buffer.byteLength(text)
      return
    }
    this.emit(text)
  }

  private queue(text: string): void {
    const len = Buffer.byteLength(text)
    if (this.pendingBytes + len > MAX_PENDING_BYTES) {
      this.droppedBytes += len
      return
    }
    this.pending.push(text)
    this.pendingBytes += len
  }

  private emit(text: string): void {
    const stream = this.stream
    if (!stream) return
    if (this.droppedBytes > 0) {
      const note = `\n=== ${this.droppedBytes} bytes of output were not logged because the log file could not be written fast enough ===\n`
      this.droppedBytes = 0
      this.emit(note)
    }
    const len = Buffer.byteLength(text)
    const limit = this.settings.sessionLogMaxSizeMb * 1024 * 1024
    if (limit > 0 && this.bytes > 0 && this.bytes + len > limit) {
      // Size limit reached: continue in the next file
      this.stream = null
      stream.end()
      this.part++
      this.queue(text)
      this.beginOpen(new Date())
      return
    }
    this.bytes += len
    stream.write(text)
  }

  private fail(err: unknown): void {
    if (this.failed) return
    this.failed = true
    this.pending = []
    this.pendingBytes = 0
    const s = this.stream
    this.stream = null
    s?.destroy()
    const where = this.path || join(this.dir, ...this.parts)
    this.onError(t('The session log {path} could not be written: {msg}', { path: where, msg: err instanceof Error ? err.message : String(err) }))
  }
}

/** Session logs of all terminal panes. */
export class SessionLogger {
  private readonly logs = new Map<string, { log: SessionLog; connId?: string }>()
  /** Logs that are ended but still writing */
  private readonly closing = new Set<Promise<void>>()

  constructor(
    private readonly deps: {
      getSettings(): Settings
      /** Folder used when no folder is set */
      defaultDir: string
      onError(paneId: string, message: string): void
    }
  ) {}

  /** Folder in which new logs are written */
  dir(settings: Settings = this.deps.getSettings()): string {
    return settings.sessionLogDir || this.deps.defaultDir
  }

  has(paneId: string): boolean {
    return this.logs.has(paneId)
  }

  /** Starts a new log for a terminal pane (an earlier log of the pane is ended). */
  start(paneId: string, target: LogTarget, now = new Date()): void {
    void this.stop(paneId)
    const settings = this.deps.getSettings()
    const dir = this.dir(settings)
    if (!isAbsolute(dir)) {
      this.deps.onError(paneId, t('The log folder {dir} is not an absolute path. Select a folder in the settings.', { dir }))
      return
    }
    const log = new SessionLog(dir, settings, target, (message) => {
      if (this.logs.get(paneId)?.log === log) this.logs.delete(paneId)
      this.deps.onError(paneId, message)
    })
    this.logs.set(paneId, { log, connId: target.connId })
    log.start(now)
  }

  write(paneId: string, data: string): void {
    this.logs.get(paneId)?.log.write(data)
  }

  stop(paneId: string): Promise<void> {
    const entry = this.logs.get(paneId)
    if (!entry) return Promise.resolve()
    this.logs.delete(paneId)
    const done = entry.log.close()
    this.closing.add(done)
    void done.finally(() => this.closing.delete(done))
    return done
  }

  /** Ends the logs of all panes of an SSH connection (connection closed or lost). */
  stopConnection(connId: string): void {
    for (const [paneId, entry] of [...this.logs]) if (entry.connId === connId) void this.stop(paneId)
  }

  /** Ends all logs; resolves when all logs, including those ended before, are written. */
  stopAll(): Promise<void> {
    for (const id of [...this.logs.keys()]) void this.stop(id)
    return Promise.all([...this.closing]).then(() => undefined)
  }

  /** Logs are open or still being written */
  get active(): boolean {
    return this.logs.size > 0 || this.closing.size > 0
  }
}
