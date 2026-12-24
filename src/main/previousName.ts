import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** Up to version 1.3, the application was named LinTerm and had its data in a folder with this name */
export const PREVIOUS_NAME = 'LinTerm'

/**
 * Without secrets.json: on macOS and Linux, the keyring gives the key of the saved passwords only to the
 * previous name. sessions.json is last, because it shows that the copy is complete.
 */
const FILES = ['settings.json', 'actions.json', 'known_hosts.json', 'trusted_commands.json', 'workspace.json', 'window.json', 'sessions.json']

/**
 * At the first start under the new name, copies the data of the previous one. Files that exist are never
 * replaced and the previous folder is not changed, so nothing is lost if a file cannot be copied.
 */
export function copyPreviousData(from: string, to: string): void {
  if (existsSync(join(to, 'sessions.json')) || !existsSync(join(from, 'sessions.json'))) return
  mkdirSync(to, { recursive: true })
  for (const name of FILES) {
    if (existsSync(join(from, name)) && !existsSync(join(to, name))) copyFileSync(join(from, name), join(to, name), constants.COPYFILE_EXCL)
  }
}
