import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, promises as fs, type Stats as LocalStats } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { SFTPWrapper, Stats } from 'ssh2'
import { t } from '@shared/i18n'

/**
 * Writes files so that a cancelled or failed transfer never costs the user the file that was there before.
 *
 * - New file: written directly and removed again when the transfer does not finish.
 * - Existing file: the new content goes to a temporary file next to it, which replaces the old file at the end.
 * - Existing file that cannot be replaced this way without changing its owner, or in a folder that does not
 *   allow new files: written in place. A copy of the old content is kept and written back on failure.
 *
 * With `Unfinished`, the temporary file of an interrupted transfer is kept and continued by the next attempt.
 */

/** Writes the new content to `path`, from `offset` on. `mode`: permissions of the replaced file, undefined for a new file */
export type WriteContent = (path: string, mode: number | undefined, offset: number) => Promise<void>

/** Unfinished file of an interrupted transfer that can be continued later */
export interface Unfinished {
  /** Temporary file next to the target; null when there is none */
  temp: string | null
  /** The temporary file is complete up to this position */
  offset: number
  /** Asked when the transfer fails: keep the temporary file (paused, connection lost) or remove it (cancelled) */
  keep(): boolean
}

const tempName = (): string => `.linterm-${randomUUID()}.part`
/** Unfinished file of a transfer, possibly of another LinTerm */
export const isTempName = (name: string): boolean => /^\.linterm-[0-9a-f-]{36}\.part$/.test(name)

function call<T>(fn: (cb: (err: Error | null | undefined, value?: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => fn((err, value) => (err ? reject(err) : resolve(value as T))))
}

const SFTP_NO_SUCH_FILE = 2

/** null if the file does not exist. Other errors, such as a lost connection, must not make a transfer forget its unfinished file. */
function goneOnly(err: unknown): null {
  const { code } = err as { code?: unknown }
  if (code === SFTP_NO_SUCH_FILE || code === 'ENOENT') return null
  throw err
}
const CLEANUP_TIMEOUT_MS = 5000

/** Deletes a file as well as possible; a lost connection may never answer */
export async function tryUnlink(sftp: SFTPWrapper, path: string): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await Promise.race([
    call<void>((cb) => sftp.unlink(path, cb)).catch(() => undefined),
    new Promise<void>((resolve) => (timer = setTimeout(resolve, CLEANUP_TIMEOUT_MS)))
  ])
  clearTimeout(timer)
}

/** Keeps the old content in a private folder on this computer while `write` changes the file in place. */
async function withBackup(save: (backup: string) => Promise<void>, write: () => Promise<void>, restore: (backup: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(join(tmpdir(), 'linterm-backup-'))
  const backup = join(dir, 'original')
  let keep = false
  try {
    await save(backup)
    try {
      await write()
    } catch (err) {
      try {
        await restore(backup)
      } catch {
        keep = true
        throw new Error(t('The transfer failed and the previous file could not be restored. Its content was saved to “{path}”.', { path: backup }))
      }
      throw err
    }
  } finally {
    if (!keep) await fs.rm(dir, { recursive: true, force: true })
  }
}

/* ------------------------------------------------------------------ */
/* Files on the server                                                 */
/* ------------------------------------------------------------------ */

/** Creates an empty file with the owner, group and permissions of `old`; false if that is not possible. */
async function createLike(sftp: SFTPWrapper, path: string, old: Stats): Promise<boolean> {
  let handle: Buffer
  try {
    handle = await call<Buffer>((cb) => sftp.open(path, 'wx', 0o600, cb))
  } catch {
    return false
  }
  await call<void>((cb) => sftp.close(handle, cb))
  const mode = old.mode & 0o7777
  try {
    let st = await call<Stats>((cb) => sftp.stat(path, cb))
    if (st.uid === old.uid && st.gid !== old.gid) {
      // Possible without administrator rights if the user is a member of the group
      await call<void>((cb) => sftp.chown(path, old.uid, old.gid, cb)).catch(() => undefined)
      st = await call<Stats>((cb) => sftp.stat(path, cb))
    }
    if (st.uid === old.uid && st.gid === old.gid) {
      await call<void>((cb) => sftp.chmod(path, mode, cb))
      return true
    }
  } catch {
    /* Not possible on this server: the caller writes in place */
  }
  await call<void>((cb) => sftp.unlink(path, cb)).catch(() => undefined)
  return false
}

/** Moves `temp` over the existing file `target`. */
async function renameOver(sftp: SFTPWrapper, temp: string, target: string): Promise<void> {
  try {
    // Replaces the file in one step (OpenSSH); a plain SFTP rename fails if the target exists
    await call<void>((cb) => sftp.ext_openssh_rename(temp, target, cb))
    return
  } catch {
    /* Extension not available: move the old file aside instead */
  }
  const aside = posix.join(posix.dirname(target), tempName())
  await call<void>((cb) => sftp.rename(target, aside, cb))
  try {
    await call<void>((cb) => sftp.rename(temp, target, cb))
  } catch (err) {
    await call<void>((cb) => sftp.rename(aside, target, cb)).catch(() => {
      throw new Error(t('The transfer failed and the previous file could not be restored. Its content was saved to “{path}”.', { path: aside }))
    })
    throw err
  }
  await call<void>((cb) => sftp.unlink(aside, cb)).catch(() => undefined)
}

export async function writeRemoteFile(sftp: SFTPWrapper, target: string, signal: AbortSignal, write: WriteContent, unfinished?: Unfinished): Promise<void> {
  let old: Stats | null = null
  try {
    old = await call<Stats>((cb) => sftp.stat(target, cb))
  } catch (err) {
    // Unknown whether the file exists: write it, but never remove it
    if ((err as { code?: unknown }).code !== SFTP_NO_SUCH_FILE) return write(target, undefined, 0)
  }
  if (!old && !unfinished) {
    try {
      return await write(target, undefined, 0)
    } catch (err) {
      await tryUnlink(sftp, target)
      throw err
    }
  }

  const mode = old ? old.mode & 0o7777 : undefined
  // Follow links, so that the file is replaced and not the link to it
  const real = old ? await call<string>((cb) => sftp.realpath(target, cb)) : target
  const started = unfinished?.temp ? await call<Stats>((cb) => sftp.stat(unfinished.temp!, cb)).catch(goneOnly) : null
  const offset = started && unfinished && started.size >= unfinished.offset ? unfinished.offset : 0
  const temp = started ? unfinished!.temp! : posix.join(posix.dirname(real), tempName())
  if (started || !old || (await createLike(sftp, temp, old))) {
    try {
      await write(temp, mode, offset)
      signal.throwIfAborted()
      if (old) await renameOver(sftp, temp, real)
      else await call<void>((cb) => sftp.rename(temp, real, cb))
      if (unfinished) unfinished.temp = null
    } catch (err) {
      if (unfinished) unfinished.temp = unfinished.keep() ? temp : null
      if (!unfinished?.temp) await tryUnlink(sftp, temp)
      throw err
    }
    return
  }
  await withBackup(
    (backup) => pipeline(sftp.createReadStream(real), createWriteStream(backup, { mode: 0o600 }), { signal }),
    () => write(real, mode, 0),
    (backup) => pipeline(createReadStream(backup), sftp.createWriteStream(real, { mode }))
  )
}

/* ------------------------------------------------------------------ */
/* Files on this computer                                              */
/* ------------------------------------------------------------------ */

async function createLocalLike(path: string, old: LocalStats): Promise<boolean> {
  try {
    await (await fs.open(path, 'wx', 0o600)).close()
  } catch {
    return false
  }
  try {
    let st = await fs.stat(path)
    if (st.uid === old.uid && st.gid !== old.gid) {
      await fs.chown(path, old.uid, old.gid).catch(() => undefined)
      st = await fs.stat(path)
    }
    if (st.uid === old.uid && st.gid === old.gid) {
      await fs.chmod(path, old.mode & 0o7777)
      return true
    }
  } catch {
    /* Not possible on this file system: the caller writes in place */
  }
  await fs.unlink(path).catch(() => undefined)
  return false
}

export async function writeLocalFile(target: string, signal: AbortSignal, write: WriteContent, unfinished?: Unfinished): Promise<void> {
  let old: LocalStats | null = null
  try {
    old = await fs.stat(target)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  if (!old && !unfinished) {
    try {
      return await write(target, undefined, 0)
    } catch (err) {
      await fs.unlink(target).catch(() => undefined)
      throw err
    }
  }

  const mode = old ? old.mode & 0o7777 : undefined
  const real = old ? await fs.realpath(target) : target
  // A read-only file stays as it is, also where the folder would allow replacing it
  if (old) await fs.access(real, fs.constants.W_OK)
  const started = unfinished?.temp ? await fs.stat(unfinished.temp).catch(goneOnly) : null
  const offset = started && unfinished && started.size >= unfinished.offset ? unfinished.offset : 0
  const temp = started ? unfinished!.temp! : join(dirname(real), tempName())
  if (started || !old || (await createLocalLike(temp, old))) {
    try {
      await write(temp, mode, offset)
      signal.throwIfAborted()
      await fs.rename(temp, real)
      if (unfinished) unfinished.temp = null
    } catch (err) {
      if (unfinished) unfinished.temp = unfinished.keep() ? temp : null
      if (!unfinished?.temp) await fs.unlink(temp).catch(() => undefined)
      throw err
    }
    return
  }
  await withBackup(
    (backup) => fs.copyFile(real, backup),
    () => write(real, mode, 0),
    (backup) => pipeline(createReadStream(backup), createWriteStream(real))
  )
}
