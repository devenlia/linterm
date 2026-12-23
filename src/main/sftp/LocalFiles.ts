import { promises as fs, type Stats } from 'node:fs'
import { basename, dirname, join, parse, resolve, sep } from 'node:path'
import type { LocalListing } from '@shared/files'
import type { RemoteEntry, Result } from '@shared/types'
import { t } from '@shared/i18n'
import { localChild } from './SftpService'

/** The files of this computer for the local pane of the file tabs. */

const STAT_PARALLEL = 32

function localMessage(err: unknown): string {
  switch ((err as NodeJS.ErrnoException)?.code) {
    case 'ENOENT':
      return t('The file or folder does not exist.')
    case 'EACCES':
    case 'EPERM':
      return t('Permission denied.')
    case 'ENOTDIR':
      return t('This is not a folder.')
  }
  return err instanceof Error ? err.message : String(err)
}

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    return { ok: false, error: localMessage(err) }
  }
}

const exists = (path: string): Promise<boolean> =>
  fs.lstat(path).then(
    () => true,
    () => false
  )

async function windowsDrives(): Promise<string[]> {
  const letters = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`)
  const found = await Promise.all(letters.map(exists))
  return letters.filter((_, i) => found[i])
}

/** Root folder and every folder below it on the way to `path` */
function crumbsOf(path: string): LocalListing['crumbs'] {
  const crumbs: LocalListing['crumbs'] = []
  for (let current = path; ; current = dirname(current)) {
    const isRoot = dirname(current) === current
    crumbs.unshift({ name: isRoot ? parse(current).root : basename(current), path: current })
    if (isRoot) return crumbs
  }
}

async function entryOf(dir: string, name: string): Promise<RemoteEntry> {
  const path = join(dir, name)
  // System files on Windows cannot always be read; they are still listed
  const own = await fs.lstat(path).catch((): Stats | null => null)
  const isLink = own?.isSymbolicLink() ?? false
  const st = isLink ? await fs.stat(path).catch(() => own) : own
  return { name, path, isDir: st?.isDirectory() ?? false, isLink, size: st?.size ?? 0, mtime: own?.mtimeMs ?? 0, mode: own?.mode ?? 0 }
}

export function listLocal(path: string): Promise<Result<LocalListing>> {
  return run(async () => {
    const dir = resolve(path)
    const names = await fs.readdir(dir)
    const entries: RemoteEntry[] = []
    for (let i = 0; i < names.length; i += STAT_PARALLEL) {
      entries.push(...(await Promise.all(names.slice(i, i + STAT_PARALLEL).map((name) => entryOf(dir, name)))))
    }
    const parent = dirname(dir)
    return {
      path: dir.length > 1 && dir.endsWith(sep) && parent !== dir ? dir.slice(0, -1) : dir,
      parent: parent === dir ? null : parent,
      crumbs: crumbsOf(dir),
      drives: process.platform === 'win32' ? await windowsDrives() : [],
      entries
    }
  })
}

function checkedChild(dir: string, name: string): string {
  try {
    return localChild(dir, name)
  } catch {
    throw new Error(t('“{name}” is not a valid name.', { name }))
  }
}

export function makeLocalDir(dir: string, name: string): Promise<Result> {
  return run(async () => {
    const path = checkedChild(resolve(dir), name)
    if (await exists(path)) throw new Error(t('“{name}” already exists.', { name }))
    await fs.mkdir(path)
  })
}

export function renameLocal(path: string, name: string): Promise<Result> {
  return run(async () => {
    const from = resolve(path)
    const to = checkedChild(dirname(from), name)
    if (from === to) return
    // Only upper and lower case changed: may be the same file on Windows and macOS
    if (from.toLowerCase() !== to.toLowerCase() && (await exists(to))) throw new Error(t('“{name}” already exists.', { name }))
    await fs.rename(from, to)
  })
}

/** Moves the items to the trash; where there is none, the error of the system is shown and nothing is deleted */
export function trashLocal(paths: string[], trash: (path: string) => Promise<void>): Promise<Result> {
  return run(async () => {
    for (const path of paths) await trash(resolve(path))
  })
}
