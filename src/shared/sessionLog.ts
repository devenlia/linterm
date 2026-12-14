/**
 * Session logs: the terminal output of a session written to a file.
 * Pure logic (file names, conversion to plain text), shared by the main process and tests.
 *
 * Only output is logged, never keyboard input. Passwords typed at a prompt without echo
 * (sudo, passwd, ssh) therefore do not appear in the log; text the server echoes does.
 */

/** Per session: 'default' as in the settings, 'on' always log, 'off' never log */
export const SESSION_LOG_MODES = ['default', 'on', 'off'] as const
export type SessionLogMode = (typeof SESSION_LOG_MODES)[number]

/** 'text': plain text without escape sequences; 'raw': the output exactly as received (for replay with cat) */
export const SESSION_LOG_FORMATS = ['text', 'raw'] as const
export type SessionLogFormat = (typeof SESSION_LOG_FORMATS)[number]

export const DEFAULT_LOG_FILE_NAME = '{session}_{date}_{time}.log'
export const LOG_FILE_NAME_MAX = 200
/** Size limits offered in the settings, in MB; 0 means no limit */
export const LOG_SIZE_LIMITS = [10, 50, 100, 500, 1000, 0] as const
export const DEFAULT_LOG_SIZE_MB = 100

export const LOG_PLACEHOLDERS = ['session', 'host', 'port', 'user', 'date', 'time'] as const
export type LogPlaceholder = (typeof LOG_PLACEHOLDERS)[number]
export type LogFileVars = Record<Exclude<LogPlaceholder, 'date' | 'time'>, string>

/** Whether a session is logged: its own setting, otherwise the global one. */
export function sessionLogEnabled(mode: SessionLogMode | undefined, globalEnabled: boolean): boolean {
  if (mode === 'on') return true
  if (mode === 'off') return false
  return globalEnabled
}

const pad = (n: number, len = 2): string => String(n).padStart(len, '0')

/** Local date as YYYY-MM-DD */
export function formatLogDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Local time as HH:MM:SS (with `sep` between the parts) */
export function formatLogTime(d: Date, sep = ':'): string {
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => pad(n)).join(sep)
}

export function formatLogTimestamp(d: Date): string {
  return `${formatLogDate(d)} ${formatLogTime(d)}`
}

/** Splits a file name pattern into folder and file parts; '/' and '\' both separate folders. */
function patternSegments(pattern: string): string[] {
  return pattern.split(/[\\/]+/)
}

/**
 * A pattern is a relative path on a single line: no drive or leading separator, no "." or ".." parts.
 * The file name part must not be empty.
 */
export function isValidLogFileName(pattern: string): boolean {
  if (!pattern.trim() || pattern.length > LOG_FILE_NAME_MAX) return false
  // eslint-disable-next-line no-control-regex -- control characters are exactly what this rejects
  if (/[\u0000-\u001f\u007f]/.test(pattern)) return false
  if (/^[\\/]/.test(pattern) || /^[a-zA-Z]:/.test(pattern)) return false
  const parts = patternSegments(pattern)
  if (!parts[parts.length - 1]?.trim()) return false
  return parts.every((p) => p.trim() !== '' && p.trim() !== '.' && p.trim() !== '..')
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\..*)?$/i

/** Names that Windows maps to devices, also with an extension (e.g. "CON", "nul.txt", "COM1.log") */
export function isWindowsReservedName(name: string): boolean {
  return WINDOWS_RESERVED.test(name.replace(/[. ]+$/, ''))
}
const PART_MAX = 120

/**
 * Makes one part of a path safe on Linux, macOS and Windows: no separators, no characters that
 * Windows rejects, no reserved device names, no trailing dots or spaces.
 */
export function sanitizeFileNamePart(s: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are replaced on purpose
  let out = s.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim()
  if (out.length > PART_MAX) out = out.slice(0, PART_MAX)
  out = out.replace(/[. ]+$/, '')
  if (!out || out === '.' || out === '..') return '_'
  if (WINDOWS_RESERVED.test(out)) out = `_${out}`
  return out
}

/**
 * The relative path of a log file for a pattern, as path parts (folders, then the file name).
 * Values of the placeholders cannot add folders: separators in them are replaced.
 * Unknown placeholders stay as they are.
 */
export function logFilePath(pattern: string, vars: LogFileVars, now: Date): string[] {
  const values: Record<LogPlaceholder, string> = {
    ...vars,
    date: formatLogDate(now),
    time: formatLogTime(now, '-')
  }
  const source = isValidLogFileName(pattern) ? pattern : DEFAULT_LOG_FILE_NAME
  return patternSegments(source).map((part) =>
    sanitizeFileNamePart(
      part.replace(/\{(\w+)\}/g, (m, key: string) =>
        (LOG_PLACEHOLDERS as readonly string[]).includes(key) ? values[key as LogPlaceholder].replace(/[\\/]/g, '_') : m
      )
    )
  )
}

/** File name for the n-th file of one log (n ≥ 2): "name.log" → "name-2.log". */
export function numberedFileName(name: string, n: number): string {
  if (n < 2) return name
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`
}

/* ------------------------------------------------------------------ */
/* Conversion to plain text                                           */
/* ------------------------------------------------------------------ */

/** Longest line kept in memory; longer lines are split. */
export const MAX_LINE_LENGTH = 16_384
const MAX_PARAMS = 64

type State = 'text' | 'esc' | 'escInter' | 'csi' | 'osc' | 'oscEsc' | 'str' | 'strEsc'

/**
 * Turns terminal output into plain text lines, as far as possible without a full terminal emulator:
 * escape sequences (colors, cursor movement, window titles) are removed, carriage return and backspace
 * overwrite the current line as on screen, and output of full-screen programs (alternate screen,
 * e.g. vim, less, htop) is left out. Sequences split across chunks are handled.
 */
export class PlainTextConverter {
  private state: State = 'text'
  private params = ''
  private line: string[] = []
  private col = 0
  private lineStart: Date | null = null
  private altScreen = false

  constructor(private readonly timestamps: boolean) {}

  /** Converts a chunk of output; returns the lines completed by it (each ending with "\n"). */
  push(data: string, now: Date = new Date()): string {
    let out = ''
    for (const ch of data) {
      const code = ch.codePointAt(0)!
      switch (this.state) {
        case 'text':
          out += this.text(ch, code, now)
          break
        case 'esc':
          this.escape(ch)
          break
        case 'escInter':
          // ESC ( B and similar: one more character that selects a character set
          this.state = 'text'
          break
        case 'csi':
          if (code >= 0x40 && code <= 0x7e) {
            this.csi(ch)
            this.state = 'text'
          } else if (code === 0x1b) {
            this.state = 'esc'
          } else if (code >= 0x20) {
            if (this.params.length < MAX_PARAMS) this.params += ch
          } else {
            out += this.control(code, now)
          }
          break
        case 'osc':
          if (code === 0x07 || code === 0x9c) this.state = 'text'
          else if (code === 0x1b) this.state = 'oscEsc'
          break
        case 'oscEsc':
          this.state = ch === '\\' ? 'text' : 'osc'
          break
        case 'str':
          if (code === 0x9c) this.state = 'text'
          else if (code === 0x1b) this.state = 'strEsc'
          break
        case 'strEsc':
          this.state = ch === '\\' ? 'text' : 'str'
          break
      }
    }
    return out
  }

  /** The unfinished last line, if any (at the end of the log). */
  flush(now: Date = new Date()): string {
    return this.line.length ? this.endLine(now) : ''
  }

  private text(ch: string, code: number, now: Date): string {
    if (code === 0x1b) {
      this.state = 'esc'
      return ''
    }
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      if (code === 0x9b) {
        this.params = ''
        this.state = 'csi'
      } else if (code === 0x9d) this.state = 'osc'
      else if (code === 0x90 || code === 0x98 || code === 0x9e || code === 0x9f) this.state = 'str'
      else return this.control(code, now)
      return ''
    }
    if (this.altScreen) return ''
    this.lineStart ??= now
    while (this.line.length < this.col) this.line.push(' ')
    this.line[this.col++] = ch
    return this.line.length >= MAX_LINE_LENGTH ? this.endLine(now) : ''
  }

  private control(code: number, now: Date): string {
    if (this.altScreen) return ''
    switch (code) {
      case 0x0a: // line feed
        return this.endLine(now)
      case 0x0d: // carriage return
        this.col = 0
        return ''
      case 0x08: // backspace
        this.col = Math.max(0, this.col - 1)
        return ''
      case 0x09: // tab
        return this.text('\t', 0x41, now)
      default:
        return ''
    }
  }

  private escape(ch: string): void {
    this.state = 'text'
    if (ch === '[') {
      this.params = ''
      this.state = 'csi'
    } else if (ch === ']') this.state = 'osc'
    else if (ch === 'P' || ch === 'X' || ch === '^' || ch === '_') this.state = 'str'
    else if ('()*+-./#% '.includes(ch)) this.state = 'escInter'
    // any other two-character sequence (ESC 7, ESC =, ESC M …) is dropped
  }

  private csi(final: string): void {
    const priv = this.params.startsWith('?')
    const nums = (priv ? this.params.slice(1) : this.params).split(';').map((p) => (p === '' ? NaN : Number(p)))
    const n = (i: number, def: number): number => {
      const v = nums[i]
      return v === undefined || !Number.isFinite(v) || v < 1 ? def : Math.min(v, MAX_LINE_LENGTH)
    }
    if (priv && (final === 'h' || final === 'l')) {
      if (nums.some((v) => v === 1049 || v === 1047 || v === 47)) this.altScreen = final === 'h'
      return
    }
    if (priv || this.altScreen) return
    switch (final) {
      case 'K': {
        const mode = Number.isFinite(nums[0]) ? nums[0] : 0
        if (mode === 0) this.line.length = Math.min(this.line.length, this.col)
        else if (mode === 1) for (let i = 0; i < Math.min(this.col + 1, this.line.length); i++) this.line[i] = ' '
        else if (mode === 2) this.line = []
        break
      }
      case 'C':
        this.col = Math.min(this.col + n(0, 1), MAX_LINE_LENGTH - 1)
        break
      case 'D':
        this.col = Math.max(0, this.col - n(0, 1))
        break
      case 'G':
        this.col = n(0, 1) - 1
        break
      case 'P': {
        // delete characters (line editing in shells)
        this.line.splice(this.col, n(0, 1))
        break
      }
      case '@': {
        // insert blank characters
        if (this.col < this.line.length) this.line.splice(this.col, 0, ...Array<string>(n(0, 1)).fill(' '))
        break
      }
    }
  }

  private endLine(now: Date): string {
    const text = this.line.join('').replace(/\s+$/, '')
    const stamp = this.timestamps ? `[${formatLogTimestamp(this.lineStart ?? now)}] ` : ''
    this.line = []
    this.col = 0
    this.lineStart = null
    return `${stamp}${text}\n`
  }
}
