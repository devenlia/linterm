/**
 * What the computer running the tests can do. Tests that need a capability skip themselves
 * where it is missing, so that the same suite runs on Linux, macOS and Windows.
 */
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export const isWindows = process.platform === 'win32'

/**
 * The test server emulates a Linux host by running remote commands through a local POSIX
 * shell (sh, process groups, signals, POSIX paths). That is only possible on Linux and macOS.
 */
export const canEmulateHost = !isWindows

/** Running as root: the action launcher then skips sudo, so the sudo prompt cannot be tested. */
export const isRoot = process.getuid?.() === 0

/** Is a program on PATH? */
export function onPath(name: string): boolean {
  const exts = isWindows ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : ['']
  return (process.env.PATH ?? '')
    .split(delimiter)
    .some((dir) => dir && exts.some((ext) => existsSync(join(dir, name + ext))))
}
