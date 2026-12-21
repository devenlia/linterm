import { z } from 'zod'
import { t } from './i18n'
import { posixQuote } from './shellQuote'

/**
 * Aktionen: Skripte (plus mitgeschickte Dateien) per Knopfdruck auf einem Host ausführen.
 *
 * Transport (siehe main/actions/ActionRunner):
 * 1. Arbeitsordner per `mktemp -d` anlegen (nur für den Benutzer lesbar).
 * 2. Jede Datei über die Standardeingabe eines exec-Kanals schreiben (`cat > …`), Größe prüfen.
 * 3. Einen Starter ausführen – in einem PTY, optional mit sudo.
 *
 * Grundregel: Benutzerinhalte (Skript, Dateien, Parameterwerte) gehen nur über die
 * Standardeingabe als Dateien hinüber. Die Befehlszeilen bestehen ausschließlich aus
 * festen Bausteinen ohne ', \ und Zeilenumbruch – so werden sie von sh, bash, zsh,
 * fish und tcsh als Login-Shell gleich verstanden.
 */

/** Name einer mitgeschickten Datei auf dem Host (nur unkritische Zeichen) */
export const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/
/** Name eines Parameters (Umgebungsvariable) */
export const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** Obergrenze für alle Dateien einer Aktion zusammen */
export const MAX_ACTION_BYTES = 100 * 1024 * 1024

export const ActionParamSchema = z.object({
  name: z.string(),
  label: z.string().max(200).catch(''),
  default: z.string().max(10_000).catch(''),
  /**
   * Secret value (password, token): entered when running, never saved in the actions file,
   * optionally saved in the encrypted vault and masked in the output.
   */
  secret: z.boolean().optional().catch(undefined),
  /**
   * A value must be entered before the action runs. Text parameters are optional unless this is true;
   * secret parameters are required unless this is false (older files have no value here).
   */
  required: z.boolean().optional().catch(undefined)
})
export type ActionParam = z.infer<typeof ActionParamSchema>

/** Must the parameter have a value before the action runs? */
export function isRequired(p: ActionParam): boolean {
  return p.secret ? p.required !== false : p.required === true
}

/** Required parameters without a value (the entered value, else the default; secret parameters are checked separately) */
export function missingParams(params: readonly ActionParam[], values: Record<string, string | undefined>): ActionParam[] {
  return params.filter((p) => !p.secret && isRequired(p) && !(values[p.name] ?? p.default))
}

/** Error for a run without a value for a required parameter, or null */
export function missingParamsError(params: readonly ActionParam[], values: Record<string, string | undefined>): string | null {
  const p = missingParams(params, values)[0]
  return p ? t('Enter a value for the required parameter “{name}”.', { name: p.label || p.name }) : null
}

export const ActionDefSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  description: z.string().max(2000).catch(''),
  script: z.string().max(1_000_000),
  /** Lokale Pfade; auf dem Host liegen sie unter ihrem Dateinamen im Arbeitsordner */
  files: z.array(z.string().min(1).max(4096)).max(50).catch([]),
  params: z.array(ActionParamSchema).max(30).catch([]),
  sudo: z.boolean().catch(false),
  /** Script variables that are not parameters, although the script reads them (e.g. set by a sourced file) */
  ignoredVars: z.array(z.string().max(64)).max(100).optional().catch(undefined),
  /** Where the action runs; missing in files from before Windows actions (= 'unix') */
  platform: z.enum(['unix', 'windows']).optional().catch(undefined)
})
export type ActionDef = z.infer<typeof ActionDefSchema>
export type ActionPlatform = 'unix' | 'windows'

/** 'unix': shell script over SSH; 'windows': PowerShell script over PowerShell Remoting (RDP sessions) */
export function actionPlatform(a: Pick<ActionDef, 'platform'>): ActionPlatform {
  return a.platform ?? 'unix'
}

/** Protocol of the sessions an action runs on */
/**
 * Index of the action that `move` swaps with: the next one in that direction that runs on the same platform,
 * because the editor lists the actions grouped by platform. -1 if there is none.
 */
export function moveTarget(list: readonly Pick<ActionDef, 'id' | 'platform'>[], id: string, delta: -1 | 1): number {
  const i = list.findIndex((a) => a.id === id)
  if (i === -1) return -1
  const platform = actionPlatform(list[i]!)
  for (let j = i + delta; j >= 0 && j < list.length; j += delta) if (actionPlatform(list[j]!) === platform) return j
  return -1
}

export function protocolForPlatform(platform: ActionPlatform): 'ssh' | 'rdp' {
  return platform === 'windows' ? 'rdp' : 'ssh'
}

export const ActionsFileSchema = z.object({
  version: z.literal(1),
  actions: z.array(ActionDefSchema)
})
export type ActionsFile = z.infer<typeof ActionsFileSchema>
export const DEFAULT_ACTIONS_FILE: ActionsFile = { version: 1, actions: [] }

/** Upper limit for one parameter value */
export const MAX_PARAM_VALUE = 10_000

/** Prefix of vault entries that hold saved values of secret parameters */
export const ACTION_SECRET_PREFIX = 'action:'

/** Vault entry ID of the saved value of a secret parameter */
export function actionSecretId(actionId: string, param: string): string {
  return `${ACTION_SECRET_PREFIX}${actionId}:${param}`
}

/** Vault entry IDs of all secret parameters of the actions */
export function actionSecretIds(actions: readonly ActionDef[]): string[] {
  return actions.flatMap((a) => a.params.filter((p) => p.secret).map((p) => actionSecretId(a.id, p.name)))
}

/** Secret parameters never keep a default value in the actions file. */
export function withoutSecretDefaults(file: ActionsFile): ActionsFile {
  return {
    ...file,
    actions: file.actions.map((a) => ({ ...a, params: a.params.map((p) => (p.secret ? { ...p, default: '' } : p)) }))
  }
}

/** Text shown in the output instead of a secret value */
export const SECRET_MASK = '***'
/** Shorter values (or lines of values) are not masked: they would hide ordinary output */
export const MIN_MASKED_LENGTH = 3

/** Strings to mask in the output: each value, and each line of multi-line values. */
export function maskedStrings(values: readonly string[]): string[] {
  const out = new Set<string>()
  for (const v of values) {
    for (const part of [v, ...v.split(/\r?\n/)]) {
      const s = part.trim()
      if (s.length >= MIN_MASKED_LENGTH) out.add(s)
    }
  }
  // Longest first, so that a value containing another one is masked as a whole
  return [...out].sort((a, b) => b.length - a.length)
}

/** Variables that LinTerm sets in every run (names starting with LINTERM_ are reserved) */
export const BUILTIN_VARS = [
  'LINTERM_SESSION',
  'LINTERM_SESSION_ID',
  'LINTERM_FOLDER',
  'LINTERM_PROTOCOL',
  'LINTERM_HOST',
  'LINTERM_PORT',
  'LINTERM_USER',
  'LINTERM_ACTION',
  'LINTERM_WORKDIR'
] as const
export type BuiltinVar = (typeof BUILTIN_VARS)[number]

/** Description of a built-in variable for the action editor */
export function builtinVarDescription(name: BuiltinVar): string {
  switch (name) {
    case 'LINTERM_SESSION':
      return t('Name of the session')
    case 'LINTERM_SESSION_ID':
      return t('Internal ID of the session; it does not change when the session is renamed or moved')
    case 'LINTERM_FOLDER':
      return t('Folder of the session in the session list, e.g. Customers/Web; empty for sessions at the top level')
    case 'LINTERM_PROTOCOL':
      return t('Protocol of the connection, e.g. ssh')
    case 'LINTERM_HOST':
      return t('Host name or IP address from the session')
    case 'LINTERM_PORT':
      return t('Port from the session')
    case 'LINTERM_USER':
      return t('Username that is logged in on the host')
    case 'LINTERM_ACTION':
      return t('Name of the action')
    case 'LINTERM_WORKDIR':
      return t('Temporary working folder with the script and the attached files')
  }
}

/** Context of a run from which the built-in variables are built */
export interface RunContext {
  session: string
  sessionId: string
  /** Folder names from the top level down to the session */
  folder: readonly string[]
  protocol: string
  host: string
  port: number
  user: string
  action: string
  workdir: string
}

/** Values of the built-in variables; passwords and other secrets are never part of them */
export function builtinVars(c: RunContext): Record<BuiltinVar, string> {
  return {
    LINTERM_SESSION: c.session,
    LINTERM_SESSION_ID: c.sessionId,
    LINTERM_FOLDER: c.folder.join('/'),
    LINTERM_PROTOCOL: c.protocol,
    LINTERM_HOST: c.host,
    LINTERM_PORT: String(c.port),
    LINTERM_USER: c.user,
    LINTERM_ACTION: c.action,
    LINTERM_WORKDIR: c.workdir
  }
}

const BUILTIN_REF = /\$\{(LINTERM_[A-Za-z0-9_]*)\}|\$(LINTERM_[A-Za-z0-9_]*)/g

/** Does the value refer to a built-in variable, e.g. `${LINTERM_HOST}` or `$LINTERM_HOST`? */
export function hasBuiltinRef(value: string): boolean {
  for (const m of value.matchAll(BUILTIN_REF)) if ((BUILTIN_VARS as readonly string[]).includes(m[1] ?? m[2] ?? '')) return true
  return false
}

/**
 * Replaces references to built-in variables (`${LINTERM_HOST}` or `$LINTERM_HOST`) in a parameter value
 * with their values for this run. Everything else, including unknown LINTERM_ names, stays as it is.
 */
export function expandBuiltins(value: string, builtins: Readonly<Record<BuiltinVar, string>>): string {
  return value.replace(BUILTIN_REF, (all, braced: string | undefined, bare: string | undefined) => {
    const name = braced ?? bare ?? ''
    return (BUILTIN_VARS as readonly string[]).includes(name) ? builtins[name as BuiltinVar] : all
  })
}

/**
 * Environment of a run: the built-in variables and the parameters. Text parameters get the entered value,
 * else the default, with references to built-in variables replaced. Secret parameters get their value
 * as it is, or an empty value when an optional secret has none.
 */
export function runVars(
  params: readonly ActionParam[],
  builtins: Record<BuiltinVar, string>,
  entered: Readonly<Record<string, string | undefined>>,
  secrets: Readonly<Record<string, string | undefined>>
): Record<string, string> {
  const vars: Record<string, string> = { ...builtins }
  for (const p of params) vars[p.name] = p.secret ? (secrets[p.name] ?? '') : expandBuiltins(entered[p.name] ?? p.default, builtins)
  return vars
}

/** Shells whose variable syntax `detectScriptVars` understands */
const SHELLS = new Set(['sh', 'bash', 'dash', 'ash', 'ksh', 'mksh', 'zsh', 'yash', 'busybox'])

/** Is the script run by a POSIX-like shell (shebang, or sh without one)? */
export function isShellScript(script: string): boolean {
  const parts = interpreterOf(script)
  let cmd = baseName(parts[0] ?? '')
  if (cmd === 'env') cmd = baseName(parts.slice(1).find((p) => !p.startsWith('-') && !p.includes('=')) ?? '')
  return SHELLS.has(cmd)
}

/**
 * Environment variables that are usually set by the system, the shell or sudo; scripts use them without
 * them being parameters.
 */
const ENVIRONMENT_VARS = new Set([
  'HOME', 'PATH', 'PWD', 'OLDPWD', 'USER', 'LOGNAME', 'SHELL', 'HOSTNAME', 'HOSTTYPE', 'OSTYPE', 'MACHTYPE',
  'UID', 'EUID', 'GROUPS', 'PPID', 'RANDOM', 'SRANDOM', 'SECONDS', 'LINENO', 'IFS', 'PS1', 'PS2', 'PS3', 'PS4',
  'TERM', 'LANG', 'LANGUAGE', 'TMPDIR', 'TZ', 'EDITOR', 'VISUAL', 'PAGER', 'MAIL', 'OPTARG', 'OPTIND', 'OPTERR',
  'REPLY', 'COLUMNS', 'LINES', 'DISPLAY', 'HISTFILE', 'HISTSIZE', 'FUNCNAME', 'PIPESTATUS', 'EPOCHSECONDS',
  'EPOCHREALTIME', 'SUDO_USER', 'SUDO_UID', 'SUDO_GID', 'SUDO_COMMAND', 'DEBIAN_FRONTEND', 'CDPATH', 'ENV',
  'POSIXLY_CORRECT', 'NO_COLOR', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'FTP_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'no_proxy', 'ftp_proxy', 'all_proxy'
])
const ENVIRONMENT_PREFIXES = ['LINTERM_', 'LC_', 'BASH_', 'BASH', 'XDG_', 'SSH_', 'ZSH_']

/** A variable that the script uses but does not set */
export interface ScriptVar {
  name: string
  /** Literal default from ${NAME:-value} or ${NAME-value}, if there is one */
  default?: string
}

const NAME_AT = /^[A-Za-z_][A-Za-z0-9_]*/
/** Names that can be parameters (environment variables) */
const PARAM_CANDIDATE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/**
 * Finds variables that a shell script reads ($NAME, ${NAME}, ${NAME:-default}) but does not set itself, so
 * the editor can offer them as parameters. This is a heuristic, not a shell parser: text in single quotes,
 * comments and quoted here-documents is ignored, and names that the script assigns (NAME=…, read NAME,
 * for NAME in, local NAME …) or that the system usually sets (HOME, PATH …) are left out. Assigned names
 * still count when the script expects them from outside: it reads them with a default or check
 * (NAME="${NAME:-value}", : "${NAME:?}") or tests them with -z/-n before it first assigns them
 * ([ -z "$NAME" ] && read NAME). Scripts for other interpreters (e.g. Python) return an empty list.
 */
export function detectScriptVars(script: string): ScriptVar[] {
  if (!isShellScript(script)) return []
  const src = script.replace(/\r\n/g, '\n')
  const used = new Map<string, ScriptVar>()
  /** Offset of the first read with a default or check operator (${NAME:-…}, ${NAME:=…}, ${NAME:?…}) */
  const guarded = new Map<string, number>()
  /** Offset of the first -z/-n test of a name ([ -z "$NAME" ]) */
  const tested = new Map<string, number>()
  /** Offsets of all reads of a name */
  const reads = new Map<string, number[]>()
  /**
   * Code outside of quotes, comments and here-documents, for finding assignments. Skipped text is replaced
   * by spaces so that offsets match the script.
   */
  const code: string[] = []
  /** Here-documents that start on the next line */
  let heredocs: { delim: string; strip: boolean; quoted: boolean }[] = []
  let i = 0
  let quote: '"' | null = null

  const note = (name: string, def?: string, at?: number): void => {
    if (at !== undefined) reads.set(name, [...(reads.get(name) ?? []), at])
    if (at !== undefined && !tested.has(name) && /-[zn]\s+"?$/.test(src.slice(Math.max(0, at - 8), at))) tested.set(name, at)
    if (!used.has(name)) used.set(name, { name, ...(def !== undefined ? { default: def } : {}) })
    else if (def !== undefined && used.get(name)!.default === undefined) used.get(name)!.default = def
  }

  /** Reads a variable reference at src[i] === '$'; returns the index after it */
  const readRef = (at: number): number => {
    const next = src[at + 1]
    if (next === '{') {
      let j = at + 2
      if (src[j] === '#' || src[j] === '!') j++
      const m = NAME_AT.exec(src.slice(j, j + 64))
      if (!m) return at + 2
      const name = m[0]
      j += name.length
      const op = /^(:?[-=?])/.exec(src.slice(j, j + 2))
      let def: string | undefined
      if (op && !guarded.has(name)) guarded.set(name, at)
      if (op && !op[1]!.endsWith('?')) {
        const end = src.indexOf('}', j)
        const raw = end === -1 ? '' : src.slice(j + op[1]!.length, end)
        // Only plain literals; anything with expansions or quotes is left to the user
        if (end !== -1 && !/[$`{"'\\\n]/.test(raw)) def = raw
      }
      note(name, def, at)
      return j
    }
    const m = NAME_AT.exec(src.slice(at + 1, at + 65))
    if (!m) return at + 1
    note(m[0], undefined, at)
    return at + 1 + m[0].length
  }

  /** Skips the body of a here-document that starts at `at` (beginning of a line) */
  const readHeredoc = (at: number, h: { delim: string; strip: boolean; quoted: boolean }): number => {
    let j = at
    while (j < src.length) {
      const eol = src.indexOf('\n', j)
      const lineEnd = eol === -1 ? src.length : eol
      const line = src.slice(j, lineEnd)
      if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) return eol === -1 ? src.length : eol + 1
      if (!h.quoted) {
        for (let k = j; k < lineEnd; k++) {
          if (src[k] === '\\') k++
          else if (src[k] === '$') k = readRef(k) - 1
        }
      }
      j = eol === -1 ? src.length : eol + 1
    }
    return j
  }

  while (i < src.length) {
    const c = src[i]!
    if (quote) {
      if (c === '\\') i += 2
      else if (c === '"') {
        quote = null
        i++
      } else if (c === '$') i = readRef(i)
      else i++
      continue
    }
    if (c === '\\') {
      i += 2
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1)
      i = end === -1 ? src.length : end + 1
    } else if (c === '"') {
      quote = '"'
      i++
    } else if (c === '#' && (i === 0 || /[\s;&|()]/.test(src[i - 1]!))) {
      const eol = src.indexOf('\n', i)
      i = eol === -1 ? src.length : eol
    } else if (c === '$') {
      if (src[i + 1] === "'") {
        // $'…' (ANSI-C quoting): no expansions inside
        let j = i + 2
        while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1
        i = j + 1
      } else i = readRef(i)
    } else if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][A-Za-z0-9_.-]*))/.exec(src.slice(i, i + 200))
      if (m) {
        // A delimiter starts with a letter; $(( 1 << 2 )) is a shift
        heredocs.push({ delim: m[2] ?? m[3] ?? m[4]!, strip: m[1] === '-', quoted: m[4] === undefined || m[0].includes('\\') })
        i += m[0].length
      } else {
        code[i] = code[i + 1] = '<'
        i += 2
      }
    } else if (c === '\n') {
      code[i] = '\n'
      i++
      for (const h of heredocs) i = readHeredoc(i, h)
      heredocs = []
    } else {
      code[i] = c
      i++
    }
  }

  // Names that the script sets itself, with the offset from which on they are set
  const text = Array.from({ length: src.length }, (_, k) => code[k] ?? ' ').join('')
  const assigned = new Map<string, number>()
  /** Offset of the first read of a name in the value of its own assignment */
  const selfRead = new Map<string, number>()
  const assign = (name: string, at: number): void => {
    if (!assigned.has(name) || assigned.get(name)! > at) assigned.set(name, at)
  }
  for (const m of text.matchAll(/(?:^|[\s;&|(])([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?\+?=/g)) {
    // NAME=value takes effect after the value, which may read the old value: NAME="${NAME:-default}"
    const valueAt = m.index + m[0].length
    const end = /[;&|\n]/.exec(text.slice(valueAt))
    const endAt = end ? valueAt + end.index : text.length
    assign(m[1]!, endAt)
    // The value reads the name itself (NAME="$NAME", export NAME=${NAME}): the name comes from outside
    const self = (reads.get(m[1]!) ?? []).find((r) => r >= valueAt && r < endAt)
    if (self !== undefined && !(selfRead.get(m[1]!)! <= self)) selfRead.set(m[1]!, self)
  }
  for (const m of text.matchAll(/\b(?:for|select)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) assign(m[1]!, m.index)
  for (const m of text.matchAll(/\b(?:read|local|declare|typeset|readonly|getopts|unset|mapfile|readarray)\b([^;&|\n]*)/g)) {
    for (const w of m[1]!.split(/\s+/)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(w)) assign(w, m.index)
  }
  /** Set by the script before it reads the name with a default, a check, a -z/-n test or in its own value? */
  const setByScript = (name: string): boolean => {
    const at = assigned.get(name)
    if (at === undefined) return false
    const expected = Math.min(guarded.get(name) ?? Infinity, tested.get(name) ?? Infinity, selfRead.get(name) ?? Infinity)
    return !(expected < at)
  }

  return [...used.values()].filter(
    (v) =>
      PARAM_CANDIDATE.test(v.name) &&
      /[A-Za-z]/.test(v.name) &&
      !setByScript(v.name) &&
      !ENVIRONMENT_VARS.has(v.name) &&
      !ENVIRONMENT_PREFIXES.some((p) => v.name.startsWith(p))
  )
}

/** Readable label for a parameter name, e.g. TARGET_VERSION or TargetVersion → "Target version" */
export function labelFromName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .join(' ')
  return words ? words[0]!.toUpperCase() + words.slice(1) : ''
}

/** Is the parameter set up only with what detection would give it (label from the name, no secret)? */
function isUntouched(p: ActionParam, detectedDefault: string | undefined): boolean {
  return !p.secret && !p.required && p.label === labelFromName(p.name) && (p.default === '' || p.default === (detectedDefault ?? ''))
}

/** Does LinTerm detect the variables of this script (shell scripts and Windows actions)? */
export function detectsVars(a: Pick<ActionDef, 'script' | 'platform'>): boolean {
  return actionPlatform(a) === 'windows' || isShellScript(a.script)
}

/** Variables that the script reads: $NAME in shell scripts, $env:NAME in Windows actions */
export function scriptVars(a: Pick<ActionDef, 'script' | 'platform'>): ScriptVar[] {
  return actionPlatform(a) === 'windows' ? detectPowerShellVars(a.script) : detectScriptVars(a.script)
}

/**
 * Parameters after the script changed from `prev` to `next`: every variable the script reads gets a
 * parameter (in the order of first use), with a label from its name and the literal default from the
 * script. Parameters of variables that the script no longer reads are dropped when the user has not
 * changed them, so that half-typed names do not stay behind; changed ones are kept (see `unusedParams`).
 * A default that still matches the previous script default follows changes of the script default.
 * Scripts without variable detection (e.g. Python) keep their parameters unchanged.
 */
export function syncParams(prev: string, next: string, a: Pick<ActionDef, 'params' | 'ignoredVars' | 'platform'>): ActionParam[] {
  if (!detectsVars({ script: next, platform: a.platform })) return a.params
  const ignored = new Set(a.ignoredVars ?? [])
  const before = new Map(scriptVars({ script: prev, platform: a.platform }).map((v) => [v.name, v.default]))
  const now = scriptVars({ script: next, platform: a.platform }).filter((v) => !ignored.has(v.name) && !v.name.startsWith('LINTERM_'))
  const existing = new Map(a.params.map((p) => [p.name, p]))
  const out: ActionParam[] = []
  for (const v of now) {
    const p = existing.get(v.name)
    if (!p) out.push({ name: v.name, label: labelFromName(v.name), default: v.default ?? '' })
    else if (!p.secret && p.default === (before.get(v.name) ?? '') && v.default !== undefined) out.push({ ...p, default: v.default })
    else out.push(p)
  }
  const used = new Set(now.map((v) => v.name))
  for (const p of a.params) {
    if (used.has(p.name)) continue
    if (ignored.has(p.name) || (before.has(p.name) && isUntouched(p, before.get(p.name)))) continue
    out.push(p)
  }
  return out.slice(0, 30)
}

/** Names of parameters that the script does not read (only where variables are detected) */
export function unusedParams(a: Pick<ActionDef, 'script' | 'params' | 'platform'>): Set<string> {
  if (!detectsVars(a)) return new Set()
  const used = new Set(scriptVars(a).map((v) => v.name))
  return new Set(a.params.filter((p) => !used.has(p.name)).map((p) => p.name))
}

/** Lines (1-based) in which the script reads the variable, for showing where a parameter is used */
export function varLines(script: string, name: string, platform?: ActionPlatform): number[] {
  const re = platform === 'windows' ? new RegExp(`\\$\\{?(?:env:)?${name}(?![A-Za-z0-9_])`, 'i') : new RegExp(`\\$\\{?[#!]?${name}(?![A-Za-z0-9_])`)
  const lines: number[] = []
  script.split('\n').forEach((line, i) => {
    if (re.test(line)) lines.push(i + 1)
  })
  return lines
}

/** Language of the script for syntax highlighting: PowerShell for Windows actions, else from the first line */
export type ScriptLanguage = 'shell' | 'powershell' | 'python' | 'perl' | 'plain'
export function scriptLanguage(script: string, platform?: ActionPlatform): ScriptLanguage {
  if (platform === 'windows') return 'powershell'
  if (isShellScript(script)) return 'shell'
  const parts = interpreterOf(script)
  let cmd = baseName(parts[0] ?? '')
  if (cmd === 'env') cmd = baseName(parts.slice(1).find((p) => !p.startsWith('-') && !p.includes('=')) ?? '')
  cmd = cmd.toLowerCase().replace(/\.exe$/, '')
  if (cmd === 'pwsh' || cmd === 'powershell') return 'powershell'
  if (/^python[0-9.]*$/.test(cmd)) return 'python'
  if (cmd === 'perl') return 'perl'
  return 'plain'
}

/** Variables of the script that are neither built in nor parameters of the action */
export function undefinedScriptVars(a: Pick<ActionDef, 'script' | 'params' | 'platform'>): ScriptVar[] {
  const params = new Set(a.params.map((p) => p.name))
  const found = actionPlatform(a) === 'windows' ? detectPowerShellVars(a.script) : detectScriptVars(a.script)
  return found.filter((v) => !params.has(v.name)).slice(0, 30)
}

/** Environment variables that Windows usually sets; PowerShell scripts use them without them being parameters */
const WINDOWS_ENVIRONMENT_VARS = new Set([
  'ALLUSERSPROFILE', 'APPDATA', 'COMMONPROGRAMFILES', 'COMPUTERNAME', 'COMSPEC', 'HOMEDRIVE', 'HOMEPATH',
  'LOCALAPPDATA', 'LOGONSERVER', 'NUMBER_OF_PROCESSORS', 'OS', 'PATH', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
  'PROGRAMDATA', 'PROGRAMFILES', 'PSMODULEPATH', 'PUBLIC', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'TMP',
  'USERDNSDOMAIN', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR'
])

/**
 * Variables that PowerShell sets itself (automatic and preference variables); scripts read them without them
 * being parameters. Lower case; names ending in "preference" are left out as well.
 */
const POWERSHELL_AUTOMATIC_VARS = new Set([
  '_', 'psitem', 'args', 'input', 'this', 'true', 'false', 'null', 'error', 'host', 'home', 'pid', 'pwd', 'profile',
  'pshome', 'psscriptroot', 'pscommandpath', 'psversiontable', 'psculture', 'psuiculture', 'psboundparameters',
  'myinvocation', 'lastexitcode', 'matches', 'executioncontext', 'shellid', 'stacktrace', 'foreach', 'switch',
  'sender', 'eventargs', 'event', 'eventsubscriber', 'ofs', 'nestedpromptlevel', 'consolefilename', 'iscoreclr',
  'islinux', 'ismacos', 'iswindows', 'enabledexperimentalfeatures', 'psdebugcontext', 'pscmdlet',
  'psdefaultparametervalues', 'pssenderinfo', 'psemailserver', 'maximumhistorycount', 'psstyle',
  'formatenumerationlimit', 'outputencoding', 'psnativecommandargumentpassing', 'pssessionapplicationname',
  'pssessionconfigurationname', 'pssessionoption', 'transcript', 'lastexitcode'
])

/** Literal default of a parameter in a param() block: 'text', "text" without expansions or a number */
const PS_DEFAULT = /^\s*=\s*(?:'((?:[^']|'')*)'|"([^"$`]*)"|(-?\d+(?:\.\d+)?)(?![\w.]))/

/** Is the text only whitespace and attributes in brackets, e.g. [CmdletBinding()]? (No regex: linear time.) */
function onlyAttributes(text: string): boolean {
  let depth = 0
  for (const c of text) {
    if (c === '[') depth++
    else if (c === ']') {
      if (--depth < 0) return false
    } else if (depth === 0 && !/\s/.test(c)) return false
  }
  return depth === 0
}

/**
 * Variables that a PowerShell script expects from outside, so the editor can offer them as parameters:
 * environment variables it reads ($env:NAME, ${env:NAME}), parameters of its param() block and variables
 * it reads but never sets ($Server). Assigned names still count when the script checks them before it
 * first sets them (if (-not $Server) { $Server = Read-Host }). A heuristic like `detectScriptVars`:
 * comments and single-quoted strings are ignored.
 */
export function detectPowerShellVars(script: string): ScriptVar[] {
  const src = script.replace(/\r\n/g, '\n')
  /** Code without comments and strings (same offsets), for assignments and param() blocks */
  const code: string[] = []
  /** Variable references: name, offset, in the environment drive or not */
  const refs: { name: string; at: number; env: boolean }[] = []

  const readRef = (at: number): number => {
    const m = /^\$(?:\{([^}\n]{1,80})\}|((?:[A-Za-z]+:)?[A-Za-z_][A-Za-z0-9_]*))/.exec(src.slice(at, at + 90))
    if (!m) return at + 1
    const full = (m[1] ?? m[2])!
    const scoped = /^([A-Za-z]+):(.*)$/.exec(full)
    if (scoped) {
      if (scoped[1]!.toLowerCase() === 'env' && PARAM_CANDIDATE.test(scoped[2]!)) refs.push({ name: scoped[2]!, at, env: true })
    } else if (PARAM_CANDIDATE.test(full)) refs.push({ name: full, at, env: false })
    return at + m[0].length
  }
  /** Reads a double-quoted string or here-string body for references; returns the index after it */
  const readExpandable = (from: number, here: boolean): number => {
    let i = from
    while (i < src.length) {
      const c = src[i]!
      if (c === '`') i += 2
      else if (here ? c === '\n' && src.startsWith('"@', i + 1) : c === '"' && src[i + 1] !== '"') return here ? i + 3 : i + 1
      else if (!here && c === '"') i += 2
      else if (c === '$') i = readRef(i)
      else i++
    }
    return i
  }

  let i = 0
  while (i < src.length) {
    const c = src[i]!
    if (c === '<' && src[i + 1] === '#') {
      const end = src.indexOf('#>', i + 2)
      i = end === -1 ? src.length : end + 2
    } else if (c === '#') {
      const eol = src.indexOf('\n', i)
      i = eol === -1 ? src.length : eol
    } else if (c === '@' && src[i + 1] === "'" && src[i + 2] === '\n') {
      const end = src.indexOf("\n'@", i + 3)
      i = end === -1 ? src.length : end + 3
    } else if (c === '@' && src[i + 1] === '"' && src[i + 2] === '\n') {
      i = readExpandable(i + 3, true)
    } else if (c === "'") {
      let j = i + 1
      while (j < src.length && !(src[j] === "'" && src[j + 1] !== "'")) j += src[j] === "'" ? 2 : 1
      i = j + 1
    } else if (c === '"') {
      i = readExpandable(i + 1, false)
    } else if (c === '`') {
      i += 2
    } else if (c === '$') {
      const next = readRef(i)
      for (let k = i; k < next; k++) code[k] = src[k]!
      i = next
    } else {
      code[i] = c
      i++
    }
  }
  const text = Array.from({ length: src.length }, (_, k) => code[k] ?? (src[k] === '\n' ? '\n' : ' ')).join('')

  // param() blocks: the one at the start of the script declares its parameters, all others (functions,
  // script blocks) declare local variables
  const params = new Map<string, ScriptVar>()
  const assigned = new Map<string, number>()
  const assign = (name: string, at: number): void => {
    const key = name.toLowerCase()
    if (!assigned.has(key) || assigned.get(key)! > at) assigned.set(key, at)
  }
  for (const m of text.matchAll(/\bparam\s*\(/gi)) {
    let depth = 0
    let end = m.index + m[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++
      else if (text[end] === ')' && --depth === 0) break
    }
    const body = text.slice(m.index + m[0].length, end)
    const top = onlyAttributes(text.slice(0, m.index))
    for (const v of body.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (POWERSHELL_AUTOMATIC_VARS.has(v[1]!.toLowerCase())) continue
      if (!top) assign(v[1]!, m.index)
      else if (PARAM_CANDIDATE.test(v[1]!) && !params.has(v[1]!.toLowerCase())) {
        const at = m.index + m[0].length + v.index + v[0].length
        const d = PS_DEFAULT.exec(src.slice(at, at + 200))
        const def = d ? (d[1]?.replace(/''/g, "'") ?? d[2] ?? d[3]) : undefined
        params.set(v[1]!.toLowerCase(), { name: v[1]!, ...(def !== undefined ? { default: def } : {}) })
      }
    }
  }
  for (const m of text.matchAll(/\bfunction\s+[\w-]+\s*\(([^)]*)\)/gi)) for (const v of m[1]!.matchAll(/\$([A-Za-z_]\w*)/g)) assign(v[1]!, m.index)
  for (const m of text.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)(?:\s*\[[^\]\n]*\])?\s*(?:(?:[-+*/%]|\?\?)?=(?!=)|\+\+|--)/g)) assign(m[1]!, m.index)
  for (const m of text.matchAll(/\bforeach\s*\(\s*\$([A-Za-z_]\w*)\s+in\b/gi)) assign(m[1]!, m.index)
  for (const m of text.matchAll(/-(?:OutVariable|ov|ErrorVariable|ev|WarningVariable|wv|InformationVariable|iv|PipelineVariable|pv)\s+[+]?([A-Za-z_]\w*)/gi)) assign(m[1]!, m.index)
  for (const m of text.matchAll(/\b(?:Set-Variable|New-Variable|sv)\s+(?:-Name\s+)?([A-Za-z_]\w*)/gi)) assign(m[1]!, m.index)
  // Environment variables are only set by assigning $env:NAME
  const envAssigned = new Set<string>()
  for (const m of src.matchAll(/\$\{?env:([A-Za-z_][A-Za-z0-9_]*)\}?\s*=(?!=)/gi)) envAssigned.add(m[1]!.toUpperCase())

  /** Is the variable read in a check for an empty value before it is first set? */
  const checkedBefore = (name: string, before: number): boolean =>
    refs.some((r) => !r.env && r.name.toLowerCase() === name.toLowerCase() && r.at < before && isCheck(r.at, r.name.length))
  const isCheck = (at: number, len: number): boolean =>
    /(?:-not\s*\(?\s*|!\s*\(?\s*|IsNullOr(?:White[Ss]pace|Empty)\(\s*|\$null\s+-eq\s+)$/i.test(src.slice(Math.max(0, at - 30), at)) ||
    /^\s*-eq\s+\$null/i.test(src.slice(at + len + 1, at + len + 20))

  const used = new Map<string, ScriptVar>()
  const add = (v: ScriptVar): void => {
    const key = v.name.toUpperCase()
    if (!used.has(key)) used.set(key, v)
  }
  for (const p of params.values()) add(p)
  for (const r of refs) {
    const upper = r.name.toUpperCase()
    const lower = r.name.toLowerCase()
    if (upper.startsWith('LINTERM_')) continue
    if (r.env) {
      if (envAssigned.has(upper) || WINDOWS_ENVIRONMENT_VARS.has(upper)) continue
      add({ name: r.name })
      continue
    }
    if (params.has(lower) || POWERSHELL_AUTOMATIC_VARS.has(lower) || lower.endsWith('preference')) continue
    const at = assigned.get(lower)
    if (at !== undefined && !checkedBefore(r.name, at)) continue
    add({ name: r.name })
  }
  return [...used.values()].filter((v) => v.name.length <= 64)
}

/** Dateiname (ohne Ordner), plattformunabhängig */
export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? ''
}

/** Prüft eine Aktion; liefert die erste Fehlermeldung oder null. */
/** Names of the files that LinTerm adds to Windows actions (see shared/remoting.ts) */
export const WINDOWS_RESERVED_NAMES = ['linterm-action.ps1', 'run.ps1', 'run.cmd'] as const

export function validateAction(a: Pick<ActionDef, 'name' | 'script' | 'files' | 'params'> & Partial<Pick<ActionDef, 'platform'>>): string | null {
  if (!a.name.trim()) return t('Enter a name.')
  if (!a.script.trim()) return t('The script is empty.')
  const names = new Set<string>()
  for (const f of a.files) {
    const n = baseName(f)
    if (!REMOTE_NAME.test(n)) {
      return t('The file name “{name}” is not possible. Use only letters, digits, periods, hyphens, plus signs and underscores, starting with a letter or digit.', { name: n || f })
    }
    // Windows file names are case-insensitive
    const key = actionPlatform(a) === 'windows' ? n.toLowerCase() : n
    if (names.has(key)) return t('Two files are named “{name}”.', { name: n })
    if (actionPlatform(a) === 'windows' && (WINDOWS_RESERVED_NAMES as readonly string[]).includes(key)) {
      return t('The file name “{name}” is reserved for files that LinTerm adds. Rename the file.', { name: n })
    }
    names.add(key)
  }
  const params = new Set<string>()
  for (const p of a.params) {
    if (!PARAM_NAME.test(p.name)) return t('The parameter name “{name}” is invalid. Use only letters, digits and underscores; the name must not start with a digit.', { name: p.name })
    if (p.name.startsWith('LINTERM_')) return t('“{name}”: Names starting with LINTERM_ are reserved.', { name: p.name })
    if (params.has(p.name)) return t('The parameter “{name}” is defined twice.', { name: p.name })
    params.add(p.name)
  }
  return null
}

/** Interpreter aus der Shebang-Zeile; ohne Shebang `sh`. */
export function interpreterOf(script: string): string[] {
  const first = script.replace(/^\uFEFF/, '').split('\n', 1)[0] ?? ''
  if (!first.startsWith('#!')) return ['sh']
  const parts = first.slice(2).trim().split(/\s+/).filter(Boolean)
  return parts.length ? parts : ['sh']
}

/** Datei mit Umgebungsvariablen (wird vom Starter eingelesen). */
export function envFile(vars: Record<string, string>): string {
  const lines = ['# Von LinTerm erzeugt']
  for (const [k, v] of Object.entries(vars)) {
    if (!PARAM_NAME.test(k)) throw new Error(`Invalid variable name: ${k}`)
    lines.push(`${k}=${posixQuote(v)}`, `export ${k}`)
  }
  return lines.join('\n') + '\n'
}

/** Dateinamen im Arbeitsordner, die LinTerm selbst verwendet */
export const LAUNCH_FILE = '.linterm-launch'
export const ENV_FILE = '.linterm-env'
export const SCRIPT_FILE = '.linterm-run'

/**
 * Starter (läuft – ggf. per sudo – im Arbeitsordner):
 * meldet per Markierung, dass er läuft (= sudo-Anmeldung erfolgreich), liest die Variablen,
 * startet das Skript mit seinem Interpreter (kein Ausführungsrecht nötig → auch bei noexec-/tmp)
 * und löscht den Ordner am Ende – auch bei Abbruch.
 */
export function launcherScript(interpreter: string[], startedMarker: string): string {
  return [
    '#!/bin/sh',
    'D=$(cd "$(dirname "$0")" && pwd) || exit 1',
    `trap 'cd / && rm -rf "$D"' EXIT`,
    `trap 'exit 129' HUP`,
    `trap 'exit 130' INT`,
    `trap 'exit 143' TERM`,
    'cd "$D" || exit 1',
    `printf '%s' ${posixQuote(startedMarker)}`,
    `. ./${ENV_FILE}`,
    `${interpreter.map(posixQuote).join(' ')} ./${SCRIPT_FILE}`,
    'rc=$?',
    'exit $rc',
    ''
  ].join('\n')
}

/** Befehlszeile prüfen: keine Zeichen, die eine Login-Shell anders verstehen könnte. */
export function assertPortableCommand(inner: string): string {
  if (/['\\\n\r]/.test(inner)) throw new Error('internal error: command contains forbidden characters')
  return `sh -c '${inner}'`
}

/** Arbeitsordner anlegen; Ausgabe: Pfad und Benutzername (je eine Zeile). */
export const WORKDIR_COMMAND = assertPortableCommand(
  'umask 077 && d=$(mktemp -d "${TMPDIR:-/tmp}/linterm-action.XXXXXX") && echo "$d" && id -un'
)

/** Vom Host gemeldeter Arbeitsordner – nur unkritische Zeichen erlaubt. */
export const WORKDIR_PATTERN = /^\/[A-Za-z0-9._/-]+\/linterm-action\.[A-Za-z0-9]+$/

/** Eine Datei über die Standardeingabe schreiben; Ausgabe: geschriebene Bytes. */
export function uploadCommand(dir: string, name: string): string {
  if (!WORKDIR_PATTERN.test(dir)) throw new Error('Invalid working folder')
  if (!REMOTE_NAME.test(name) && name !== LAUNCH_FILE && name !== ENV_FILE && name !== SCRIPT_FILE) {
    throw new Error(`Invalid file name: ${name}`)
  }
  return assertPortableCommand(`cat > "${dir}/${name}" && wc -c < "${dir}/${name}"`)
}

/** Arbeitsordner wieder entfernen (wenn die Übertragung scheitert). */
export function cleanupCommand(dir: string): string {
  if (!WORKDIR_PATTERN.test(dir)) throw new Error('Invalid working folder')
  return assertPortableCommand(`rm -rf "${dir}"`)
}

/**
 * Starter ausführen. Mit `sudoPrompt`: als root über sudo (Prompt = Markierung, die LinTerm
 * im Datenstrom erkennt); ist der Benutzer schon root, ohne sudo.
 * Der äußere Teil räumt den Ordner auf, falls der Starter gar nicht erst läuft (z. B. sudo abgelehnt).
 */
export function runCommand(dir: string, sudoPrompt: string | null): string {
  if (!WORKDIR_PATTERN.test(dir)) throw new Error('Invalid working folder')
  if (sudoPrompt !== null && !/^[A-Za-z0-9:[\]_-]+$/.test(sudoPrompt)) throw new Error('Invalid marker')
  const launch = `sh "${dir}/${LAUNCH_FILE}"`
  const cleanup = `trap "rm -rf ${dir}" EXIT; trap "exit 129" HUP; trap "exit 130" INT; trap "exit 143" TERM`
  const body =
    sudoPrompt === null
      ? launch
      : `if [ "$(id -u)" = 0 ]; then ${launch}; else sudo -p "${sudoPrompt}" -- ${launch}; fi`
  return assertPortableCommand(`${cleanup}; ${body}`)
}

/** Zufällige Kennung für Markierungen */
export function randomTag(bytes = 12): string {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Erkennt Markierungen im Datenstrom eines Terminals und entfernt sie aus der Ausgabe.
 * Markierungen können auf mehrere Datenpakete verteilt ankommen; ein möglicher Anfang
 * am Ende eines Pakets wird kurz zurückgehalten (höchstens `holdMs`).
 */
export class MarkerFilter {
  private pending = ''
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly markers: Record<string, () => void>,
    private readonly emit: (text: string) => void,
    private readonly holdMs = 60
  ) {}

  push(data: string): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    let s = this.pending + data
    this.pending = ''
    let out = ''
    for (;;) {
      let best: { idx: number; marker: string } | null = null
      for (const m of Object.keys(this.markers)) {
        const idx = s.indexOf(m)
        if (idx !== -1 && (!best || idx < best.idx)) best = { idx, marker: m }
      }
      if (!best) break
      out += s.slice(0, best.idx)
      s = s.slice(best.idx + best.marker.length)
      if (out) this.emit(out)
      out = ''
      this.markers[best.marker]!()
    }
    // Möglichen Anfang einer Markierung am Ende zurückhalten
    let keep = 0
    for (const m of Object.keys(this.markers)) {
      for (let n = Math.min(m.length - 1, s.length); n > keep; n--) {
        if (s.endsWith(m.slice(0, n))) {
          keep = n
          break
        }
      }
    }
    out += s.slice(0, s.length - keep)
    this.pending = s.slice(s.length - keep)
    if (out) this.emit(out)
    if (this.pending) this.timer = setTimeout(() => this.flush(), this.holdMs)
  }

  /** Zurückgehaltenen Rest ausgeben. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const p = this.pending
    this.pending = ''
    if (p) this.emit(p)
  }
}

/** Template: install all available system updates with the host's package manager */
export function systemUpdatesTemplate(id: string): ActionDef {
  return {
    id,
    name: t('Install system updates'),
    description: t('Installs all available updates with the package manager of the host (apt, dnf, yum, zypper, pacman or apk).'),
    script: [
      '#!/bin/sh',
      '# ' + t('Installs all available updates with the package manager of the host.'),
      '# ' + t('Supported: apt (Debian, Ubuntu), dnf and yum (RHEL, Fedora), zypper (SUSE), pacman (Arch), apk (Alpine).'),
      'set -e',
      'if command -v apt-get >/dev/null 2>&1; then',
      '  export DEBIAN_FRONTEND=noninteractive',
      '  apt-get update',
      '  apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade',
      'elif command -v dnf >/dev/null 2>&1; then',
      '  dnf -y upgrade',
      'elif command -v yum >/dev/null 2>&1; then',
      '  yum -y update',
      'elif command -v zypper >/dev/null 2>&1; then',
      '  zypper --non-interactive refresh',
      '  zypper --non-interactive update',
      'elif command -v pacman >/dev/null 2>&1; then',
      '  pacman -Syu --noconfirm',
      'elif command -v apk >/dev/null 2>&1; then',
      '  apk update',
      '  apk upgrade',
      'else',
      `  echo "${t('No supported package manager was found on this host.')}" >&2`,
      '  exit 1',
      'fi',
      '',
      'if [ "$REBOOT" = "yes" ]; then',
      '  if [ -f /var/run/reboot-required ] || { command -v needs-restarting >/dev/null 2>&1 && ! needs-restarting -r >/dev/null 2>&1; }; then',
      `    echo "${t('A restart is required. The host restarts in one minute.')}"`,
      '    shutdown -r +1',
      '  else',
      `    echo "${t('No restart is required.')}"`,
      '  fi',
      'fi',
      ''
    ].join('\n'),
    files: [],
    params: [{ name: 'REBOOT', label: t('Restart if required (yes or no)'), default: 'no' }],
    sudo: true
  }
}

/** Template: system information of a Windows host */
export function windowsSystemInfoTemplate(id: string): ActionDef {
  return {
    id,
    name: t('Show Windows system information'),
    description: t('Shows the operating system, uptime, pending restart and free disk space of a Windows host.'),
    script: [
      '# ' + t('Shows the operating system, uptime, pending restart and free disk space.'),
      '$os = Get-CimInstance Win32_OperatingSystem',
      '"{0} ({1}, build {2})" -f $os.Caption, $os.OSArchitecture, $os.BuildNumber',
      `"${t('Uptime')}: {0:%d}d {0:hh}h {0:mm}m" -f ((Get-Date) - $os.LastBootUpTime)`,
      "$pending = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired')",
      `"${t('Restart pending')}: {0}" -f $pending`,
      "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' |",
      "  Format-Table DeviceID, @{ n = 'Size (GB)'; e = { [math]::Round($_.Size / 1GB, 1) } }, @{ n = 'Free (GB)'; e = { [math]::Round($_.FreeSpace / 1GB, 1) } } -AutoSize |",
      '  Out-String',
      ''
    ].join('\n'),
    files: [],
    params: [],
    sudo: false,
    platform: 'windows'
  }
}

/** New empty action for Windows hosts */
export function emptyWindowsAction(id: string): ActionDef {
  return {
    id,
    name: t('New Windows action'),
    description: '',
    script: `"${t('Hello from')} $env:COMPUTERNAME"\n`,
    files: [],
    params: [],
    sudo: false,
    platform: 'windows'
  }
}

export function emptyAction(id: string): ActionDef {
  return {
    id,
    name: t('New action'),
    description: '',
    script: `#!/bin/sh\nset -e\necho "${t('Hello from')} $(hostname)"\n`,
    files: [],
    params: [],
    sudo: false
  }
}

/**
 * Replaces secret values in terminal output with `SECRET_MASK`.
 * Values can arrive split over several chunks: the end of a chunk that could be the start of a
 * value is held back briefly (at most `holdMs`).
 */
export class SecretMasker {
  private readonly secrets: string[]
  private readonly hold: number
  private pending = ''
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    values: readonly string[],
    private readonly emit: (text: string) => void,
    private readonly holdMs = 60
  ) {
    this.secrets = maskedStrings(values)
    this.hold = Math.max(0, ...this.secrets.map((s) => s.length - 1))
  }

  push(data: string): void {
    if (this.secrets.length === 0) {
      if (data) this.emit(data)
      return
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.process(this.pending + data, false)
    if (this.pending) this.timer = setTimeout(() => this.flush(), this.holdMs)
  }

  /** Emits the held back rest. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const p = this.pending
    this.pending = ''
    if (p) this.process(p, true)
  }

  private process(s: string, final: boolean): void {
    // Matches are only searched where the longest value still fits completely,
    // so a shorter value is never masked in place of a longer one that starts at the same position
    let safe = final ? s.length : s.length - this.hold
    // Do not split a surrogate pair between emitted text and the held back rest
    if (safe > 0 && safe < s.length && /[\uD800-\uDBFF]/.test(s[safe - 1]!)) safe--
    let out = ''
    let pos = 0
    while (pos < safe) {
      const hit = this.secrets.find((sec) => s.startsWith(sec, pos))
      if (hit) {
        out += SECRET_MASK
        pos += hit.length
      } else {
        out += s[pos]
        pos++
      }
    }
    this.pending = final ? '' : s.slice(pos)
    if (out) this.emit(out)
  }
}
