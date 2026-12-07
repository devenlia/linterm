/**
 * What the computer running the tests can do. Tests that need a capability skip themselves
 * where it is missing, so that the same suite runs on Linux, macOS and Windows.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, delimiter, join } from 'node:path'

export const isWindows = process.platform === 'win32'

/**
 * The test server emulates a Linux host by running remote commands through a local POSIX
 * shell (sh, process groups, signals, POSIX paths). That is only possible on Linux and macOS.
 */
export const canEmulateHost = !isWindows

/**
 * The sudo file browser runs GNU find and stat on the host (as on Linux servers).
 * macOS has BSD versions with other options, so the emulated host cannot answer there.
 */
export const hasGnuFind = ((): boolean => {
  if (!canEmulateHost) return false
  try {
    return execFileSync('find', ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().includes('GNU')
  } catch {
    return false
  }
})()

/** Running as root: the action launcher then skips sudo, so the sudo prompt cannot be tested. */
export const isRoot = process.getuid?.() === 0

/** Is a program on PATH? */
export function onPath(name: string): boolean {
  const exts = isWindows ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : ['']
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((dir) => dir && exts.some((ext) => existsSync(join(dir, name + ext))))
}

/**
 * Address for a test SSH agent: a Unix socket in `dir`, or a named pipe on Windows
 * (where the OpenSSH agent and others listen on pipes).
 */
export function agentSocketPath(dir: string, name: string): string {
  return isWindows ? `\\\\.\\pipe\\linterm-test-${basename(dir)}-${name}` : join(dir, name)
}
