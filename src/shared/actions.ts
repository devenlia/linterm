import { z } from 'zod'
import { t } from './i18n'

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
  secret: z.boolean().optional().catch(undefined)
})
export type ActionParam = z.infer<typeof ActionParamSchema>

export const ActionDefSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  description: z.string().max(2000).catch(''),
  script: z.string().max(1_000_000),
  /** Lokale Pfade; auf dem Host liegen sie unter ihrem Dateinamen im Arbeitsordner */
  files: z.array(z.string().min(1).max(4096)).max(50).catch([]),
  params: z.array(ActionParamSchema).max(30).catch([]),
  sudo: z.boolean().catch(false)
})
export type ActionDef = z.infer<typeof ActionDefSchema>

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

/** Immer gesetzte Variablen */
export const BUILTIN_VARS = ['LINTERM_HOST', 'LINTERM_PORT', 'LINTERM_USER', 'LINTERM_SESSION'] as const

/** Dateiname (ohne Ordner), plattformunabhängig */
export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? ''
}

/** Prüft eine Aktion; liefert die erste Fehlermeldung oder null. */
export function validateAction(a: Pick<ActionDef, 'name' | 'script' | 'files' | 'params'>): string | null {
  if (!a.name.trim()) return t('Enter a name.')
  if (!a.script.trim()) return t('The script is empty.')
  const names = new Set<string>()
  for (const f of a.files) {
    const n = baseName(f)
    if (!REMOTE_NAME.test(n)) {
      return t('The file name “{name}” is not possible. Use only letters, digits, periods, hyphens, plus signs and underscores, starting with a letter or digit.', { name: n || f })
    }
    if (names.has(n)) return t('Two files are named “{name}”.', { name: n })
    names.add(n)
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

/** Sicheres Quoting für POSIX-sh (nur für Dateiinhalte, nie für Befehlszeilen). */
export function posixQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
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
