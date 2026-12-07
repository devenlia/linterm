/**
 * Shells for the local terminal: pure parsing and naming, shared by the main process
 * (detection, spawning) and tests. Detection itself lives in src/main/local/shells.ts.
 */

/** A shell the user can pick for the local terminal. */
export interface LocalShell {
  /**
   * Stable ID that is stored in the settings: 'powershell', 'pwsh', 'cmd', 'wsl:<distro>'
   * on Windows, the absolute path of the executable on Linux and macOS.
   */
  id: string
  label: string
}

/** Upper bound for shell IDs coming from the renderer or the settings file. */
export const SHELL_ID_MAX = 300

/** Shells listed in /etc/shells that are not meant for interactive use. */
const NOT_INTERACTIVE = new Set(['nologin', 'false', 'true', 'git-shell', 'rbash', 'sync', 'shutdown', 'halt'])

/** Last path component (works for '/' and '\\' separators). */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/**
 * Absolute paths of interactive shells from the contents of /etc/shells
 * (comments, blank lines, duplicates and login blockers such as nologin removed).
 */
export function parseEtcShells(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line.startsWith('/') || /\s/.test(line) || line.length > SHELL_ID_MAX) continue
    if (NOT_INTERACTIVE.has(baseName(line))) continue
    if (!out.includes(line)) out.push(line)
  }
  return out
}

/** WSL distribution names: letters, digits, '.', '_' and '-', starting with a letter or digit (never read as an option). */
const WSL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * Distribution names from the output of `wsl.exe --list --quiet`.
 * wsl.exe writes UTF-16LE unless WSL_UTF8=1 is set, so both encodings are accepted.
 * Internal distributions of Docker Desktop are left out: they have no usable shell.
 */
export function parseWslList(output: Uint8Array): string[] {
  const utf16 = output.includes(0)
  let text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(output)
  text = text.replace(/^\uFEFF/, '').replace(/\0/g, '')
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const name = raw.trim()
    if (!WSL_NAME.test(name) || /^docker-desktop(-data)?$/i.test(name)) continue
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/** Labels for Unix shells: the file name, with the path added where two shells share a name. */
export function labelUnixShells(paths: string[]): LocalShell[] {
  return paths.map((path) => {
    const name = baseName(path)
    const clash = paths.some((p) => p !== path && baseName(p) === name)
    return { id: path, label: clash ? `${name} (${path})` : name }
  })
}

export const wslShellId = (distro: string): string => `wsl:${distro}`
