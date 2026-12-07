import { execFile } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { access, readFile, realpath } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { t } from '@shared/i18n'
import { labelUnixShells, parseEtcShells, parseWslList, wslShellId, type LocalShell } from '@shared/shells'

/** Program and arguments to start a shell with. */
export interface ShellCommand {
  file: string
  args: string[]
}

export interface DetectedShell {
  shell: LocalShell
  command: ShellCommand
}

/** How long a detection result is reused; installing a shell or a WSL distribution shows up after that. */
const CACHE_MS = 30_000
let cache: { at: number; result: Promise<DetectedShell[]> } | null = null

/** Shells installed on this computer, in the order they are offered. */
export function detectShells(): Promise<DetectedShell[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), result: process.platform === 'win32' ? detectWindows() : detectUnix() }
  return cache.result
}

/* ------------------------------------------------------------------ */
/* Linux and macOS                                                      */
/* ------------------------------------------------------------------ */

async function isExecutable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function detectUnix(): Promise<DetectedShell[]> {
  // The end-to-end tests may provide their own list instead of /etc/shells
  const file = (process.env.LINTERM_E2E && process.env.LINTERM_SHELLS_FILE) || '/etc/shells'
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch {
    // No /etc/shells (rare, e.g. minimal containers): only the login shell from $SHELL is offered
  }
  const candidates = parseEtcShells(text)
  const login = process.env.SHELL
  if (login && parseEtcShells(login).length === 1 && !candidates.includes(login)) candidates.unshift(login)

  // On merged-/usr systems /bin/bash and /usr/bin/bash are the same program: offer it once.
  const seen = new Set<string>()
  const paths: string[] = []
  for (const path of candidates) {
    if (!(await isExecutable(path))) continue
    let real = path
    try {
      real = await realpath(path)
    } catch {
      // Keep the listed path if it cannot be resolved
    }
    if (seen.has(real)) continue
    seen.add(real)
    paths.push(path)
  }
  // Login shell on macOS, so that ~/.profile or ~/.zprofile are loaded (as in Terminal.app)
  const args = process.platform === 'darwin' ? ['-l'] : []
  return labelUnixShells(paths).map((shell) => ({ shell, command: { file: shell.id, args } }))
}

/* ------------------------------------------------------------------ */
/* Windows                                                              */
/* ------------------------------------------------------------------ */

function systemDir(): string {
  return join(process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows', 'System32')
}

/** PowerShell 7 and later: on PATH or in its default installation folder. */
function findPwsh(): string | undefined {
  const dirs = (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean)
  if (process.env.ProgramFiles) dirs.push(join(process.env.ProgramFiles, 'PowerShell', '7'))
  for (const dir of dirs) {
    const file = join(dir, 'pwsh.exe')
    if (existsSync(file)) return file
  }
  return undefined
}

/** Installed WSL distributions; none if WSL is not installed or not set up. */
function listWslDistros(wsl: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(wsl, ['--list', '--quiet'], { encoding: 'buffer', timeout: 5000, windowsHide: true }, (err, stdout) => {
      // Without distributions wsl.exe exits with an error and prints help text: nothing to offer
      resolve(err ? [] : parseWslList(stdout))
    })
  })
}

async function detectWindows(): Promise<DetectedShell[]> {
  const sys = systemDir()
  const out: DetectedShell[] = []
  const powershell = join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  if (existsSync(powershell)) out.push({ shell: { id: 'powershell', label: 'Windows PowerShell' }, command: { file: powershell, args: ['-NoLogo'] } })
  const pwsh = findPwsh()
  if (pwsh) out.push({ shell: { id: 'pwsh', label: 'PowerShell' }, command: { file: pwsh, args: ['-NoLogo'] } })
  const comspec = process.env.ComSpec && /(^|\\)cmd\.exe$/i.test(process.env.ComSpec) ? process.env.ComSpec : join(sys, 'cmd.exe')
  if (existsSync(comspec)) out.push({ shell: { id: 'cmd', label: t('Command Prompt') }, command: { file: comspec, args: [] } })
  const wsl = join(sys, 'wsl.exe')
  if (existsSync(wsl)) {
    for (const distro of await listWslDistros(wsl)) {
      // --cd ~ starts in the Linux home folder instead of the Windows one
      out.push({ shell: { id: wslShellId(distro), label: `${distro} (WSL)` }, command: { file: wsl, args: ['--distribution', distro, '--cd', '~'] } })
    }
  }
  return out
}
