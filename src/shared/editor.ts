/**
 * Opening remote files in a terminal editor (nano, vim, …) over an existing SSH connection.
 * Pure command building, shared by the main process and tests.
 */
import { assertPortableCommand } from './actions'

/** Editors offered in the settings; any other value is a custom command. */
export const EDITOR_PRESETS = ['nano', 'vim', 'vi', 'micro', 'emacs -nw', 'mcedit'] as const
/** Setting value for the default editor of the server ($VISUAL, then $EDITOR, then vi). */
export const SYSTEM_EDITOR = '$EDITOR'
export const DEFAULT_EDITOR = 'nano'
export const EDITOR_COMMAND_MAX = 200
/** Upper bound for remote paths coming from the renderer. */
export const EDITOR_PATH_MAX = 4096

/** Editor commands are a single line without control characters. */
export function isValidEditorCommand(cmd: string): boolean {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what this rejects
  return cmd.trim().length > 0 && cmd.length <= EDITOR_COMMAND_MAX && !/[\u0000-\u001f\u007f]/.test(cmd)
}

/** Quote a value for a POSIX shell. */
export function posixQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/**
 * Shell word for a remote path. `~` stays the home folder; relative paths get a `./` prefix
 * so that a name such as "-R" or "+cmd" is never read as an option of the editor.
 */
export function remotePathWord(path: string): string {
  if (path === '~') return '"$HOME"'
  if (path.startsWith('~/')) return `"$HOME"/${posixQuote(path.slice(2))}`
  return posixQuote(path.startsWith('/') ? path : `./${path}`)
}

/** The editor part of the command line; the setting value is the user's own shell text. */
export function editorWord(editor: string): string {
  return editor.trim() === SYSTEM_EDITOR ? '${VISUAL:-${EDITOR:-vi}}' : editor.trim()
}

/** Marker for the sudo password prompt (only characters that need no quoting). */
const MARKER = /^[A-Za-z0-9:[\]_-]+$/

/**
 * POSIX script that replaces itself with the editor. With `sudoPrompt`, the editor runs as root:
 * sudo prints the marker as its prompt so that LinTerm can answer it with the password.
 */
export function editorScript(editor: string, path: string, sudoPrompt: string | null): string {
  if (!isValidEditorCommand(editor)) throw new Error('Invalid editor command')
  if (path.length === 0 || path.length > EDITOR_PATH_MAX || path.includes('\0')) throw new Error('Invalid path')
  const run = `${editorWord(editor)} ${remotePathWord(path)}`
  if (sudoPrompt === null) return `exec ${run}`
  if (!MARKER.test(sudoPrompt)) throw new Error('Invalid marker')
  return `if [ "$(id -u)" = 0 ]; then exec ${run}; else exec sudo -p "${sudoPrompt}" -- ${run}; fi`
}

/**
 * Command line for the SSH exec request. The login shell of the server can be any shell
 * (sh, bash, zsh, fish, tcsh), and file names from the server are untrusted, so the real
 * script is sent hex encoded and decoded by `sh` with awk: the command line itself only
 * contains characters that every shell reads the same way.
 */
export function editorCommand(editor: string, path: string, sudoPrompt: string | null): string {
  return portableScript(editorScript(editor, path, sudoPrompt))
}

/** Run any POSIX script through `sh`, independent of the login shell. */
export function portableScript(script: string): string {
  const hex = Array.from(new TextEncoder().encode(script), (b) => b.toString(16).padStart(2, '0')).join('')
  const decode =
    `LC_ALL=C awk -v f=%c -v h=0123456789abcdef -v s=${hex} ` +
    '"BEGIN{for(i=1;i<length(s);i+=2)printf(f,(index(h,substr(s,i,1))-1)*16+index(h,substr(s,i+1,1))-1)}"'
  // The decoded script goes through a variable instead of `eval "$(…)"`: bash 3.2 (/bin/sh on macOS)
  // brace-expands the quoted awk program inside a command substitution within double quotes.
  return assertPortableCommand(`s=$(${decode}) && eval "$s"`)
}
