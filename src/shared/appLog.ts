import { z } from 'zod'
import type { TreeNode } from './types'

/**
 * Application logs: what LinTerm itself does (connections, errors, crashes), as opposed to
 * session logs, which record terminal output. Entries are written as one JSON object per line
 * so that the redacted export can treat every field by its meaning.
 *
 * Rules for log calls:
 * - The message is a fixed text; variable values go into fields (`log.info('Connected', { host })`).
 * - Never log passwords, passphrases, tokens or key contents. Fields with such names are removed anyway.
 */

export const LOG_LEVELS = ['off', 'error', 'warn', 'info', 'debug'] as const
export type LogLevelSetting = (typeof LOG_LEVELS)[number]
export type LogLevel = Exclude<LogLevelSetting, 'off'>
export const DEFAULT_LOG_LEVEL: LogLevelSetting = 'info'

const RANK: Record<LogLevelSetting, number> = { off: 0, error: 1, warn: 2, info: 3, debug: 4 }

/** Whether an entry of `level` is written with the level setting `setting` */
export function levelEnabled(setting: LogLevelSetting, level: LogLevel): boolean {
  return RANK[level] <= RANK[setting]
}

export type LogValue = string | number | boolean | null
export type LogFields = Record<string, LogValue>

export interface LogEntry {
  /** ISO time */
  t: string
  level: LogLevel
  /** Area of the app, e.g. "ssh" or "renderer" */
  scope: string
  msg: string
  data?: LogFields
}

export const LOG_SCOPE_RE = /^[a-z][a-z0-9-]{0,31}$/
const LOG_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,39}$/
export const LOG_MESSAGE_MAX = 500
export const LOG_VALUE_MAX = 4000
export const LOG_FIELDS_MAX = 20

/** Field names that may hold secrets; their values are never written */
const SECRET_KEY_RE = /pass|secret|token|credential|private|cookie|otp|^key$/i
export const REMOVED = '[removed]'

const LogValueSchema = z.union([z.string().max(LOG_VALUE_MAX), z.number(), z.boolean(), z.null()])
export const LogLevelSchema = z.enum(['error', 'warn', 'info', 'debug'])
export const LogScopeSchema = z.string().regex(LOG_SCOPE_RE)
export const LogMessageSchema = z.string().max(LOG_MESSAGE_MAX)
/** Fields from the renderer (checked in the main process) */
export const LogFieldsSchema = z
  .record(z.string().regex(LOG_KEY_RE), LogValueSchema)
  .refine((r) => Object.keys(r).length <= LOG_FIELDS_MAX)
export const LogEntrySchema = z.object({
  t: z.string().max(40),
  level: LogLevelSchema,
  scope: LogScopeSchema,
  msg: LogMessageSchema,
  data: LogFieldsSchema.optional()
})

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

/** Builds an entry that fits the limits; fields that may hold secrets are emptied */
export function makeEntry(level: LogLevel, scope: string, msg: string, data: LogFields | undefined, now: Date): LogEntry {
  const entry: LogEntry = {
    t: now.toISOString(),
    level,
    scope: LOG_SCOPE_RE.test(scope) ? scope : 'app',
    msg: truncate(msg, LOG_MESSAGE_MAX)
  }
  if (data) {
    const fields: LogFields = {}
    let n = 0
    for (const [key, value] of Object.entries(data)) {
      if (n >= LOG_FIELDS_MAX) break
      if (!LOG_KEY_RE.test(key) || value === undefined) continue
      n++
      if (SECRET_KEY_RE.test(key)) fields[key] = REMOVED
      else if (typeof value === 'string') fields[key] = truncate(value, LOG_VALUE_MAX)
      else if (typeof value === 'number') fields[key] = Number.isFinite(value) ? value : null
      else if (typeof value === 'boolean' || value === null) fields[key] = value
    }
    if (n > 0) entry.data = fields
  }
  return entry
}

export function serializeEntry(entry: LogEntry): string {
  return JSON.stringify(entry) + '\n'
}

/** Fields describing an error: its message, a system error code and, optionally, the stack */
export function errorFields(err: unknown, withStack = false): LogFields {
  if (err instanceof z.ZodError) {
    // Only where and what kind of problem: the values themselves may be anything
    return { error: `Invalid data: ${err.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.code}`).join(', ')}` }
  }
  if (err instanceof Error) {
    const fields: LogFields = { error: err.message || err.name }
    const code = (err as { code?: unknown }).code
    if ((typeof code === 'string' || typeof code === 'number') && /^[A-Z0-9_]{1,40}$/.test(String(code))) fields.code = String(code)
    if (withStack && err.stack) fields.stack = err.stack
    return fields
  }
  return { error: String(err) }
}

/**
 * How a request that returned an error to the window is logged. Cancelled dialogs are a decision of
 * the user, and the file browser asking for a closed connection is expected; neither is a problem.
 */
export function failedRequest(channel: string, error: string, texts: { cancelled: string; notConnected: string }): { level: LogLevel; msg: string } {
  if (error === texts.cancelled) return { level: 'info', msg: 'A request was cancelled by the user' }
  if (error === texts.notConnected && channel.startsWith('sftp:')) return { level: 'debug', msg: 'A file browser request had no connection' }
  return { level: 'warn', msg: 'A request failed' }
}

/** Requests handled faster than this are not logged: they say nothing about a problem and hide the rest */
export const SLOW_REQUEST_MS = 200

/** Level of an error on the console of the window. IronRDP polls the clipboard and reports every failed attempt, e.g. without focus. */
export function consoleErrorLevel(message: string): LogLevel {
  return message.startsWith('Clipboard monitoring error:') ? 'debug' : 'error'
}

/* ------------------------------------------------------------------ */
/* Redaction                                                          */
/* ------------------------------------------------------------------ */

export type RedactCategory = 'host' | 'ip' | 'user' | 'session' | 'path' | 'url' | 'email' | 'fingerprint' | 'name'

/** A value known to be private, e.g. a host name from the sessions; it is replaced wherever it appears */
export interface KnownValue {
  category: RedactCategory
  value: string
}

/** Fields whose values are technical (IDs, numbers, states set by the code) and stay as they are */
const SAFE_KEYS = new Set([
  'arch',
  'backend',
  'bytes',
  'bytesIn',
  'bytesOut',
  'channel',
  'chrome',
  'cipher',
  'code',
  'cols',
  'column',
  'connId',
  'count',
  'durationMs',
  'electron',
  'exitCode',
  'format',
  'idleMs',
  'kex',
  'keyType',
  'kind',
  'level',
  'line',
  'locale',
  'method',
  'methods',
  'node',
  'osRelease',
  'paneId',
  'platform',
  'port',
  'protocol',
  'rdpCount',
  'reason',
  'requestId',
  'retry',
  'rows',
  'signal',
  'sshCount',
  'stage',
  'state',
  'status',
  'store',
  'version'
])
/** A safe field must still look like a technical value; anything else is redacted */
const SAFE_VALUE_RE = /^[\w.:+-]{0,64}$/

/** Fields with private values: replaced by a placeholder per value, e.g. <host-1> */
const PSEUDONYM_KEYS: Record<string, RedactCategory> = {
  host: 'host',
  domain: 'host',
  address: 'ip',
  user: 'user',
  username: 'user',
  session: 'session',
  folder: 'name',
  name: 'name',
  path: 'path',
  file: 'path',
  dir: 'path',
  keyPath: 'path',
  fingerprint: 'fingerprint',
  url: 'url',
  source: 'url'
}

/** Fields with free text (error messages): private values in the text are replaced */
const TEXT_KEYS = new Set(['error', 'message', 'detail', 'stack'])

export const REDACTED = '[redacted]'

/** Names of LinTerm's own files, which look like host names but are not private */
const OWN_NAMES = new Set(['sessions.json', 'settings.json', 'actions.json', 'known_hosts.json', 'secrets.json', 'window.json', 'linterm.log', 'e.g', 'i.e'])

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const PLACEHOLDER = '<[a-z]+-\\d+>'
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()]+/gi
const USER_AT_HOST_RE = new RegExp(`(${PLACEHOLDER}|[\\w.+-]+)@(${PLACEHOLDER}|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)`, 'gi')
const SHA_FINGERPRINT_RE = /\b(?:SHA256|SHA1|MD5):[A-Za-z0-9+/=:]{16,}/g
const HEX_FINGERPRINT_RE = /\b(?:[0-9a-f]{2}:){15,}[0-9a-f]{2}\b/gi
const WINDOWS_PATH_RE = /\b[A-Za-z]:\\[^\s"'<>|]*/g
const UNC_PATH_RE = /\\\\[^\s"'<>|]+/g
const POSIX_PATH_RE = /(^|[\s"'(=,[])(~?\/[^\s"'()<>,\]]+)/g
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const IPV6_RE = /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:)*[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:)*[0-9a-f]{0,4})(?![\w:])/gi
const DOMAIN_RE = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}\b/gi
/** Long runs of key or token characters, e.g. public keys or encoded data */
const LONG_DATA_RE = /[A-Za-z0-9+/=_-]{40,}/g

/**
 * Replaces private data in log entries by placeholders. The same value always gets the same
 * placeholder (within one redactor), so entries about the same host can still be related.
 *
 * Works on an allowlist: fields keep their value only when they are known to be technical;
 * unknown fields are redacted, free text is cleaned of known values and anything that looks
 * like a host, address, path, URL, user name or fingerprint.
 */
export class Redactor {
  private readonly tokens = new Map<string, string>()
  private readonly counters = new Map<RedactCategory, number>()
  private readonly known = new Map<string, RedactCategory>()
  private readonly knownRe: RegExp | null

  constructor(known: readonly KnownValue[]) {
    for (const { category, value } of known) {
      const v = value.trim()
      // Very short values (e.g. "pi") would replace parts of ordinary words
      if (v.length < 3 || this.known.has(v.toLowerCase())) continue
      this.known.set(v.toLowerCase(), category)
    }
    const values = [...this.known.keys()].sort((a, b) => b.length - a.length)
    this.knownRe = values.length ? new RegExp(`(?<![\\w.-])(?:${values.map(escapeRe).join('|')})(?![\\w-])`, 'gi') : null
  }

  /** Placeholder for a private value */
  pseudonym(category: RedactCategory, value: string): string {
    const key = `${category}\0${category === 'host' || category === 'email' ? value.toLowerCase() : value}`
    let token = this.tokens.get(key)
    if (!token) {
      const n = (this.counters.get(category) ?? 0) + 1
      this.counters.set(category, n)
      token = `<${category}-${n}>`
      this.tokens.set(key, token)
    }
    return token
  }

  /**
   * Removes private data from free text; `code` keeps names such as Object.keys (for stack traces).
   * `known: false` leaves known values alone, for the fixed message texts: a folder named "Windows" must not change them.
   */
  scrubText(text: string, code = false, known = true): string {
    let s = text
    // Whole URLs and paths first, so that known values inside them do not split them
    s = s.replace(URL_RE, (m) => this.pseudonym('url', m))
    s = s.replace(SHA_FINGERPRINT_RE, (m) => this.pseudonym('fingerprint', m))
    s = s.replace(HEX_FINGERPRINT_RE, (m) => this.pseudonym('fingerprint', m))
    s = s.replace(WINDOWS_PATH_RE, (m) => this.pseudonym('path', m))
    s = s.replace(UNC_PATH_RE, (m) => this.pseudonym('path', m))
    s = s.replace(POSIX_PATH_RE, (_m, before: string, path: string) => before + this.pseudonym('path', path))
    if (known && this.knownRe) s = s.replace(this.knownRe, (m) => this.pseudonym(this.known.get(m.toLowerCase()) ?? 'name', m))
    s = s.replace(USER_AT_HOST_RE, (m, user: string, host: string) => {
      const u = user.startsWith('<') ? user : this.pseudonym('user', user)
      const h = host.startsWith('<') ? host : this.pseudonym(/^[\d.]+$/.test(host) ? 'ip' : 'host', host)
      return `${u}@${h}`
    })
    s = s.replace(IPV4_RE, (m) => this.pseudonym('ip', m))
    s = s.replace(IPV6_RE, (m) => (/[0-9a-f]/i.test(m) ? this.pseudonym('ip', m) : m))
    if (!code) s = s.replace(DOMAIN_RE, (m) => (OWN_NAMES.has(m.toLowerCase()) ? m : this.pseudonym('host', m)))
    s = s.replace(LONG_DATA_RE, REDACTED)
    return s
  }

  private field(key: string, value: LogValue): LogValue {
    if (value === null || typeof value === 'boolean') return value
    if (SAFE_KEYS.has(key)) {
      if (typeof value === 'number') return value
      return SAFE_VALUE_RE.test(value) ? value : this.scrubText(value)
    }
    if (typeof value === 'number') return REDACTED
    if (value === REMOVED) return value
    const category = PSEUDONYM_KEYS[key]
    if (category) return value ? this.pseudonym(category, value) : value
    if (TEXT_KEYS.has(key)) return this.scrubText(value, key === 'stack')
    return REDACTED
  }

  redactEntry(entry: LogEntry): LogEntry {
    const out: LogEntry = { t: entry.t, level: entry.level, scope: entry.scope, msg: this.scrubText(entry.msg, false, false) }
    if (entry.data) {
      out.data = {}
      for (const [key, value] of Object.entries(entry.data)) out.data[key] = this.field(key, value)
    }
    return out
  }

  /** Redacts one line of a log file; null for lines that are not a valid entry (they are left out) */
  redactLine(line: string): string | null {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return null
    }
    const entry = LogEntrySchema.safeParse(parsed)
    return entry.success ? JSON.stringify(this.redactEntry(entry.data)) : null
  }
}

/** Redacts the text of log files; lines that cannot be read are left out and counted */
export function redactLogText(text: string, redactor: Redactor): { lines: string[]; dropped: number } {
  const lines: string[] = []
  let dropped = 0
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const r = redactor.redactLine(line)
    if (r === null) dropped++
    else lines.push(r)
  }
  return { lines, dropped }
}

/**
 * Settings that help to understand a problem and contain nothing private: switches, numbers
 * and choices from a fixed list (no names, paths or other free text).
 */
export function settingsSummary(settings: Record<string, unknown>, shape: Record<string, z.ZodType>): Record<string, LogValue> {
  const out: Record<string, LogValue> = {}
  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      out[key] = value
      continue
    }
    if (typeof value !== 'string') continue
    let schema = shape[key]
    while (schema instanceof z.ZodCatch || schema instanceof z.ZodDefault || schema instanceof z.ZodOptional) schema = schema.unwrap() as z.ZodType
    if (schema instanceof z.ZodEnum) out[key] = value
  }
  return out
}

/** Name of an exported log file, e.g. linterm-logs-redacted-2026-12-09-1015.log */
export function exportLogFileName(now: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`
  return `linterm-logs-redacted-${stamp}.log`
}

/** Private values of a session tree: folder and session names, hosts, users, key files */
export function knownValuesOfTree(tree: readonly TreeNode[]): KnownValue[] {
  const out: KnownValue[] = []
  const walk = (nodes: readonly TreeNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'folder') {
        out.push({ category: 'name', value: node.name })
        walk(node.children)
        continue
      }
      const c = node.config
      out.push({ category: 'session', value: node.name }, { category: 'user', value: c.username })
      if (c.protocol !== 'command') out.push({ category: 'host', value: c.host })
      if (c.command) out.push({ category: 'path', value: c.command })
      if (c.keyPath) out.push({ category: 'path', value: c.keyPath })
      if (c.startDir) out.push({ category: 'path', value: c.startDir })
      if (c.domain) out.push({ category: 'host', value: c.domain })
    }
  }
  walk(tree)
  return out
}
