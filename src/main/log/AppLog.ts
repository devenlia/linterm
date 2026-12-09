import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import {
  levelEnabled,
  makeEntry,
  serializeEntry,
  type LogEntry,
  type LogFields,
  type LogLevel,
  type LogLevelSetting
} from '@shared/appLog'

export const LOG_FILE = 'linterm.log'
/** A file is continued in a new one at this size; with the older files kept, the logs use at most 10 MB */
export const MAX_FILE_BYTES = 2 * 1024 * 1024
/** Older files kept: linterm.1.log (newest) … linterm.4.log (oldest) */
export const KEPT_FILES = 4
/** Entries kept in memory until the log folder is known (start of the app) */
const MAX_EARLY = 500

const olderFile = (n: number): string => `linterm.${n}.log`

/**
 * Application log of the main process (one file for the main process and the window).
 * Writes synchronously, so entries about a crash are on disk before the app ends; the
 * volume is small (connections, errors), and debug entries only when that level is set.
 */
export class AppLog {
  private fd: number | null = null
  private size = 0
  private folder: string | null = null
  private level: LogLevelSetting = 'debug'
  private early: LogEntry[] = []
  private failed = false

  constructor(private readonly echo: boolean = false) {}

  /** Starts writing to `folder`; entries logged before are written now if the level allows them */
  init(folder: string, level: LogLevelSetting): void {
    this.folder = folder
    this.level = level
    const early = this.early
    this.early = []
    for (const e of early) if (levelEnabled(level, e.level)) this.append(serializeEntry(e))
  }

  get dir(): string | null {
    return this.folder
  }

  setLevel(level: LogLevelSetting): void {
    this.level = level
    // Turned off: close the file, so it is not held open (e.g. on Windows, where it could not be deleted)
    if (level === 'off') this.closeFile()
  }

  write(level: LogLevel, scope: string, msg: string, data?: LogFields): void {
    if (!levelEnabled(this.level, level)) return
    const entry = makeEntry(level, scope, msg, data, new Date())
    if (this.echo) process.stderr.write(`[${entry.level}] ${entry.scope}: ${entry.msg}${entry.data ? ' ' + JSON.stringify(entry.data) : ''}\n`)
    if (!this.folder) {
      if (this.early.length < MAX_EARLY) this.early.push(entry)
      return
    }
    this.append(serializeEntry(entry))
  }

  /** Log files that exist, oldest first */
  files(): string[] {
    if (!this.folder) return []
    const names = [...Array.from({ length: KEPT_FILES }, (_, i) => olderFile(KEPT_FILES - i)), LOG_FILE]
    return names.map((n) => join(this.folder!, n))
  }

  /** Content of all log files, oldest first (missing files are skipped) */
  readAll(): string {
    let text = ''
    for (const path of this.files()) {
      try {
        text += readFileSync(path, 'utf8')
        if (text && !text.endsWith('\n')) text += '\n'
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
    }
    return text
  }

  close(): void {
    this.closeFile()
  }

  private closeFile(): void {
    if (this.fd === null) return
    try {
      closeSync(this.fd)
    } catch {
      /* closing a log file cannot be handled in any useful way */
    }
    this.fd = null
  }

  private open(): void {
    mkdirSync(this.folder!, { recursive: true, mode: 0o700 })
    // 'a' creates the file only readable by the user and always appends
    this.fd = openSync(join(this.folder!, LOG_FILE), 'a', 0o600)
    this.size = fstatSync(this.fd).size
  }

  private rotate(): void {
    this.closeFile()
    const dir = this.folder!
    rmSync(join(dir, olderFile(KEPT_FILES)), { force: true })
    for (let n = KEPT_FILES - 1; n >= 1; n--) {
      try {
        renameSync(join(dir, olderFile(n)), join(dir, olderFile(n + 1)))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
    }
    renameSync(join(dir, LOG_FILE), join(dir, olderFile(1)))
    this.open()
  }

  private append(line: string): void {
    if (this.failed || !this.folder) return
    try {
      if (this.fd === null) this.open()
      const bytes = Buffer.byteLength(line)
      if (this.size > 0 && this.size + bytes > MAX_FILE_BYTES) this.rotate()
      writeSync(this.fd!, line)
      this.size += bytes
    } catch (err) {
      // The log cannot report its own failure; stop trying and say it once on the console
      this.failed = true
      this.closeFile()
      process.stderr.write(`LinTerm: the application log cannot be written: ${err instanceof Error ? err.message : String(err)}\n`)
    }
  }
}

/** The application log of this process */
export const appLog = new AppLog(!!process.env.ELECTRON_RENDERER_URL)

export interface Logger {
  error(msg: string, data?: LogFields): void
  warn(msg: string, data?: LogFields): void
  info(msg: string, data?: LogFields): void
  debug(msg: string, data?: LogFields): void
}

/** Logger for one area of the app, e.g. `const log = logger('ssh')` */
export function logger(scope: string, target: AppLog = appLog): Logger {
  return {
    error: (msg, data) => target.write('error', scope, msg, data),
    warn: (msg, data) => target.write('warn', scope, msg, data),
    info: (msg, data) => target.write('info', scope, msg, data),
    debug: (msg, data) => target.write('debug', scope, msg, data)
  }
}
