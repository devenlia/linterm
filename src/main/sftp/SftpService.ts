import { createWriteStream, promises as fs } from 'node:fs'
import { basename, dirname, join as localJoin } from 'node:path'
import { posix, win32 } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import type { RemoteEntry, Result, TransferDirection, TransferEvent } from '@shared/types'
import { describeError } from '../ssh/SshManager'
import type { SudoFs } from './SudoFs'
import { downloadFile, uploadFile, type CopyOptions } from './copyFile'
import { isTempName, tryUnlink, writeLocalFile, writeRemoteFile, type Unfinished } from './replaceFile'
import { compareFiles, folderMode, numberedName, type CompareResult, type ConflictSide, type FileInfo, type SyncItem, type TransferConflict, type TransferOptions } from '@shared/files'
import { t } from '@shared/i18n'
import { isWindowsReservedName } from '@shared/sessionLog'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000
const MAX_DEPTH = 32

/** Transfers of one connection that run at the same time; the others wait */
const MAX_PARALLEL = 3
/** Smaller files are simply copied again after an interruption */
const RESUME_MIN_BYTES = 1024 * 1024
const COMPARE_MAX = 50_000

interface Transfer {
  event: TransferEvent
  /** Path on the server */
  remote: string
  abort: AbortController
  lastEmit: number
  /** Does the whole transfer; called again to continue it */
  work: (tr: Transfer) => Promise<void>
  /** Files (targets) that are finished, and their size */
  done: Set<string>
  doneBytes: number
  /** Why the running transfer was stopped */
  stopAs: 'paused' | 'cancelled' | 'error' | null
  running: Promise<void> | null
  /** The file that `unfinished` belongs to */
  source: string
  unfinished: Unfinished
  stopped: (event: TransferEvent) => void
}

/** Connection of a transfer, with sudo access while sudo mode is on */
interface Access {
  connId: string
  sftp: SFTPWrapper
  sudo: [SudoFs, string] | null
}

interface TreeSize {
  bytes: number
  files: number
}

function p<T>(fn: (cb: (err: Error | null | undefined, value?: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    fn((err, value) => (err ? reject(err) : resolve(value as T)))
  })
}

function sftpMessage(err: unknown): string {
  const e = err as { code?: number | string; message?: string }
  // SFTP-Statuscodes
  switch (e?.code) {
    case 2:
      return t('The file or folder does not exist.')
    case 3:
      return t('Permission denied.')
    case 4:
      return e.message && !/^failure$/i.test(e.message) ? e.message : t('The operation failed. The folder may not be empty or may already exist.')
  }
  return describeError(err)
}

/**
 * Lokaler Pfad für einen Namen, den der Server liefert (Download).
 * Ein bösartiger Server kann beliebige Namen schicken, z. B. "../../.bashrc" oder unter Windows
 * "..\\AppData\\…\\Startup\\x.bat", um außerhalb des Zielordners zu schreiben (vgl. CVE-2019-6111).
 * Solche Namen werden abgelehnt; das Ergebnis liegt immer direkt in `dir`.
 */
export function localChild(dir: string, name: string, platform: NodeJS.Platform = process.platform): string {
  const isWin = platform === 'win32'
  const path = isWin ? win32 : posix
  const unsafe =
    name === '' ||
    name === '.' ||
    name === '..' ||
    name.includes('\0') ||
    name.includes('/') ||
    // Windows: backslash separates paths, ":" is for drives and data streams, Windows removes dots and
    // spaces at the end (".. " would become ".."), device names such as "CON" or "COM1.txt" open a device,
    // and some characters are not allowed in names
    (isWin &&
      (name.includes('\\') ||
        name.includes(':') ||
        /[. ]$/.test(name) ||
        isWindowsReservedName(name) ||
        /[<>"|?*]/.test(name) ||
        [...name].some((c) => c.charCodeAt(0) < 0x20)))
  const target = path.join(dir, name)
  const rel = path.relative(path.resolve(dir), path.resolve(target))
  // Zusätzlich: Ziel muss genau eine Ebene unter `dir` liegen
  if (unsafe || rel === '' || rel === '..' || rel.includes(path.sep) || path.isAbsolute(rel)) {
    throw new Error(t('The server sent an unsafe file name: “{name}”', { name: JSON.stringify(name).slice(1, -1).slice(0, 200) }))
  }
  return target
}

/** Local path of a file in a compared folder; every part of the path is checked like a name from the server */
function localPathIn(dir: string, path: string): string {
  return path.split('/').reduce((parent, name) => localChild(parent, name), dir)
}

async function localSide(path: string): Promise<ConflictSide | null> {
  try {
    const st = await fs.stat(path)
    return { isDir: st.isDirectory(), size: st.size, mtime: st.mtimeMs }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

async function statOrNull(sftp: SFTPWrapper, path: string): Promise<Stats | null> {
  try {
    return await p<Stats>((cb) => sftp.stat(path, cb))
  } catch (err) {
    if ((err as { code?: unknown }).code === 2) return null
    throw err
  }
}

export class SftpService {
  private readonly transfers = new Map<string, Transfer>()

  constructor(
    private readonly deps: {
      getSftp(connId: string): Promise<SFTPWrapper>
      onTransfer(e: TransferEvent): void
      /** A transfer ended; one that failed or was cancelled can still be started again */
      onTransferEnd?(e: TransferEvent, remote: string): void
      confirm(message: string, detail: string): Promise<boolean>
      /** Moves a file on this computer to the trash */
      trash(path: string): Promise<void>
      /** sudo-Modus: Passwort, falls für diese Verbindung aktiv */
      sudoPassword?(connId: string): string | undefined
      sudoFs?: SudoFs
    }
  ) {}

  /** sudo aktiv? → [Zugriff, Passwort] */
  private sudo(connId: string): [SudoFs, string] | null {
    const pw = this.deps.sudoPassword?.(connId)
    return pw !== undefined && this.deps.sudoFs ? [this.deps.sudoFs, pw] : null
  }

  private async run<T>(fn: () => Promise<T>): Promise<Result<T>> {
    try {
      return { ok: true, value: await fn() }
    } catch (err) {
      return { ok: false, error: sftpMessage(err) }
    }
  }

  home(connId: string): Promise<Result<string>> {
    return this.run(async () => {
      const sftp = await this.deps.getSftp(connId)
      return p<string>((cb) => sftp.realpath('.', cb))
    })
  }

  list(connId: string, path: string): Promise<Result<RemoteEntry[]>> {
    return this.run(async () => {
      const sudo = this.sudo(connId)
      if (sudo) return sortEntries(await sudo[0].list(connId, sudo[1], path))
      const sftp = await this.deps.getSftp(connId)
      const items = await p<FileEntryWithStats[]>((cb) => sftp.readdir(path, cb))
      const entries = await Promise.all(
        items.map(async (item): Promise<RemoteEntry> => {
          const full = posix.join(path, item.filename)
          const mode = item.attrs.mode ?? 0
          const isLink = (mode & S_IFMT) === S_IFLNK
          let isDir = (mode & S_IFMT) === S_IFDIR
          let size = item.attrs.size ?? 0
          if (isLink) {
            try {
              const target = await p<Stats>((cb) => sftp.stat(full, cb))
              isDir = target.isDirectory()
              size = target.size
            } catch {
              /* defekter Link */
            }
          }
          return { name: item.filename, path: full, isDir, isLink, size, mtime: (item.attrs.mtime ?? 0) * 1000, mode }
        })
      )
      return sortEntries(entries.filter((e) => e.name !== '.' && e.name !== '..'))
    })
  }

  mkdir(connId: string, path: string): Promise<Result> {
    return this.run(async () => {
      const sudo = this.sudo(connId)
      if (sudo) return sudo[0].mkdir(connId, sudo[1], path)
      const sftp = await this.deps.getSftp(connId)
      await p<void>((cb) => sftp.mkdir(path, cb))
    })
  }

  rename(connId: string, from: string, to: string): Promise<Result> {
    return this.run(async () => {
      if (from === to) return
      const sudo = this.sudo(connId)
      if (sudo) {
        if (from.toLowerCase() !== to.toLowerCase() && (await sudo[0].stat(connId, sudo[1], to)))
          throw new Error(t('“{name}” already exists.', { name: posix.basename(to) }))
        return sudo[0].rename(connId, sudo[1], from, to)
      }
      const sftp = await this.deps.getSftp(connId)
      if (from.toLowerCase() !== to.toLowerCase()) {
        const exists = await p<Stats>((cb) => sftp.stat(to, cb)).then(
          () => true,
          () => false
        )
        if (exists) throw new Error(t('“{name}” already exists.', { name: posix.basename(to) }))
      }
      await p<void>((cb) => sftp.rename(from, to, cb))
    })
  }

  remove(connId: string, paths: string[]): Promise<Result> {
    return this.run(async () => {
      const sudo = this.sudo(connId)
      if (sudo) return sudo[0].remove(connId, sudo[1], paths)
      const sftp = await this.deps.getSftp(connId)
      for (const path of paths) await this.removeRecursive(sftp, path, 0)
    })
  }

  private async removeRecursive(sftp: SFTPWrapper, path: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    const st = await p<Stats>((cb) => sftp.lstat(path, cb))
    if (st.isDirectory()) {
      const items = await p<FileEntryWithStats[]>((cb) => sftp.readdir(path, cb))
      for (const item of items) {
        if (item.filename === '.' || item.filename === '..') continue
        await this.removeRecursive(sftp, posix.join(path, item.filename), depth + 1)
      }
      await p<void>((cb) => sftp.rmdir(path, cb))
    } else {
      await p<void>((cb) => sftp.unlink(path, cb))
    }
  }

  /** Changes the permissions; `recursive`: also of everything inside the folders (symbolic links are left out) */
  chmod(connId: string, paths: string[], mode: number, recursive: boolean): Promise<Result> {
    return this.run(async () => {
      const sudo = this.sudo(connId)
      if (sudo) {
        for (const path of paths) {
          if (recursive && (await sudo[0].stat(connId, sudo[1], path))?.isDir) await sudo[0].chmodRecursive(connId, sudo[1], path, mode, folderMode(mode))
          else await sudo[0].chmod(connId, sudo[1], path, mode)
        }
        return
      }
      const sftp = await this.deps.getSftp(connId)
      const change = async (path: string, depth: number): Promise<void> => {
        if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
        const st = await p<Stats>((cb) => (depth === 0 ? sftp.stat(path, cb) : sftp.lstat(path, cb)))
        if (st.isSymbolicLink()) return
        const isDir = st.isDirectory()
        if (recursive && isDir) {
          for (const item of await p<FileEntryWithStats[]>((cb) => sftp.readdir(path, cb))) {
            if (item.filename !== '.' && item.filename !== '..') await change(posix.join(path, item.filename), depth + 1)
          }
        }
        // Folders last: the new permissions may not allow opening them any more
        await p<void>((cb) => sftp.chmod(path, recursive && isDir ? folderMode(mode) : mode, cb))
      }
      for (const path of paths) await change(path, 0)
    })
  }

  /* ---------------------------------------------------------------- */
  /* Transfers                                                        */
  /* ---------------------------------------------------------------- */

  cancel(id: string): void {
    const tr = this.transfers.get(id)
    if (!tr) return
    if (tr.event.status === 'running') this.stop(tr, 'cancelled')
    else {
      // Not running: nothing will clean up after it
      void this.discard(tr)
      this.settle(tr, 'cancelled')
    }
  }

  /** Stops a transfer so that `resume` can continue it */
  pause(id: string): void {
    const tr = this.transfers.get(id)
    if (tr?.event.status === 'running') this.stop(tr, 'paused')
    else if (tr?.event.status === 'waiting') this.settle(tr, 'paused')
  }

  /** Continues a paused or failed transfer, or starts a cancelled one again */
  resume(id: string): void {
    const tr = this.transfers.get(id)
    if (!tr || tr.event.status === 'running' || tr.event.status === 'waiting') return
    tr.event = { ...tr.event, status: 'waiting', message: undefined }
    this.deps.onTransfer({ ...tr.event })
    this.startWaiting(tr.event.connId)
  }

  /** The user removed these transfers from the list: unfinished files are deleted */
  forget(ids: string[]): void {
    for (const id of ids) {
      const tr = this.transfers.get(id)
      if (!tr || tr.event.status === 'running' || tr.event.status === 'waiting') continue
      this.transfers.delete(id)
      void this.discard(tr)
    }
  }

  /** The connection was lost: transfers fail, but can be continued after connecting again */
  connectionLost(connId: string): void {
    for (const tr of this.transfers.values()) {
      if (tr.event.connId !== connId) continue
      if (tr.event.status === 'running') this.stop(tr, 'error')
      else if (tr.event.status === 'waiting') this.settle(tr, 'error', t('The connection was closed.'))
    }
  }

  /** Whether `closeConnection` has something to clean up */
  hasTransfers(connId: string): boolean {
    return [...this.transfers.values()].some((tr) => tr.event.connId === connId)
  }

  /** The user closes the connection: cancels its transfers and removes their unfinished files, as long as it is open */
  async closeConnection(connId: string): Promise<void> {
    const own = [...this.transfers.values()].filter((tr) => tr.event.connId === connId)
    for (const tr of own) this.cancel(tr.event.id)
    await Promise.all(own.map((tr) => tr.running ?? this.discard(tr)))
    for (const tr of own) this.transfers.delete(tr.event.id)
  }

  private stop(tr: Transfer, as: 'paused' | 'cancelled' | 'error'): void {
    tr.stopAs = as
    tr.abort.abort()
  }

  /** Removes the unfinished file of a transfer */
  private async discard(tr: Transfer): Promise<void> {
    const temp = tr.unfinished.temp
    tr.unfinished.temp = null
    if (!temp) return
    if (tr.event.direction === 'download') await fs.unlink(temp).catch(() => undefined)
    else {
      const sftp = await this.deps.getSftp(tr.event.connId).catch(() => null)
      if (sftp) await tryUnlink(sftp, temp)
    }
  }

  /** Adds a transfer to the queue; the promise settles when it stops for the first time */
  private enqueue(connId: string, direction: TransferDirection, name: string, targetDir: string, remote: string, work: (tr: Transfer) => Promise<void>): Promise<TransferEvent> {
    return new Promise((resolve) => {
      const tr: Transfer = {
        event: { id: crypto.randomUUID(), connId, direction, name, targetDir, bytes: 0, total: 0, filesDone: 0, filesTotal: 0, status: 'waiting' },
        remote,
        abort: new AbortController(),
        lastEmit: 0,
        work,
        done: new Set(),
        doneBytes: 0,
        stopAs: null,
        running: null,
        source: '',
        unfinished: { temp: null, offset: 0, keep: () => tr.stopAs !== 'cancelled' && tr.unfinished.offset > 0 },
        stopped: resolve
      }
      this.transfers.set(tr.event.id, tr)
      this.deps.onTransfer({ ...tr.event })
      this.startWaiting(connId)
    })
  }

  private startWaiting(connId: string): void {
    const own = [...this.transfers.values()].filter((tr) => tr.event.connId === connId)
    let free = MAX_PARALLEL - own.filter((tr) => tr.event.status === 'running').length
    for (const tr of own) {
      if (free <= 0) return
      if (tr.event.status !== 'waiting') continue
      free--
      tr.running = this.execute(tr)
    }
  }

  private async execute(tr: Transfer): Promise<void> {
    tr.abort = new AbortController()
    tr.stopAs = null
    tr.event = { ...tr.event, status: 'running', bytes: tr.doneBytes + (tr.unfinished.temp ? tr.unfinished.offset : 0), filesDone: tr.done.size }
    this.deps.onTransfer({ ...tr.event })
    try {
      await tr.work(tr)
      tr.running = null
      this.settle(tr, 'done')
    } catch (err) {
      tr.running = null
      const as = (tr.stopAs as Transfer['stopAs']) ?? 'error'
      if (as === 'cancelled') await this.discard(tr)
      this.settle(tr, as, as !== 'error' ? undefined : tr.stopAs ? t('The connection was closed.') : sftpMessage(err))
    }
    this.startWaiting(tr.event.connId)
  }

  private settle(tr: Transfer, status: 'done' | 'error' | 'cancelled' | 'paused', message?: string): void {
    if (status === 'cancelled') {
      tr.done.clear()
      tr.doneBytes = 0
    }
    tr.event = { ...tr.event, status, message }
    // Everything but a finished transfer can be continued or started again
    if (status === 'done') this.transfers.delete(tr.event.id)
    this.deps.onTransfer({ ...tr.event })
    if (status !== 'paused') this.deps.onTransferEnd?.({ ...tr.event }, tr.remote)
    tr.stopped({ ...tr.event })
  }

  private progress(tr: Transfer, delta: number): void {
    tr.event.bytes += delta
    const now = Date.now()
    if (now - tr.lastEmit > 120) {
      tr.lastEmit = now
      this.deps.onTransfer({ ...tr.event })
    }
  }

  private setTotal(tr: Transfer, size: TreeSize): void {
    tr.event = { ...tr.event, total: size.bytes, filesTotal: size.files }
  }

  /** One file of a transfer; files that were finished before an interruption are not copied again */
  private async file(tr: Transfer, target: string, source: { size: number; mtime: number }, copy: (unfinished: Unfinished | undefined) => Promise<void>): Promise<void> {
    if (tr.done.has(target)) return
    // Continue only if the source is still the same file
    const key = `${target}\0${source.size}\0${source.mtime}`
    if (tr.source !== key) {
      await this.discard(tr)
      tr.unfinished.offset = 0
      tr.source = key
    }
    await copy(source.size >= RESUME_MIN_BYTES ? tr.unfinished : undefined)
    tr.done.add(target)
    tr.doneBytes += source.size
    tr.event.filesDone = tr.done.size
    // Exact again after a file that changed while it was read
    tr.event.bytes = tr.doneBytes
  }

  private copyOptions(tr: Transfer, size: number, mode: number | undefined, offset: number, mtime: number | undefined): CopyOptions {
    tr.unfinished.offset = offset
    tr.event.bytes = tr.doneBytes + offset
    return {
      signal: tr.abort.signal,
      mode,
      offset,
      size,
      mtime,
      onBytes: (n) => this.progress(tr, n),
      onWritten: (position) => (tr.unfinished.offset = position)
    }
  }

  /** Items that already exist in the target folder */
  conflicts(connId: string, direction: TransferDirection, sources: string[], targetDir: string): Promise<Result<TransferConflict[]>> {
    return this.run(async () => {
      const remote = (path: string): Promise<ConflictSide | null> => this.remoteSide(connId, path)
      const found: TransferConflict[] = []
      for (const path of sources) {
        const name = direction === 'upload' ? basename(path) : posix.basename(path)
        const target = direction === 'upload' ? await remote(posix.join(targetDir, name)) : await localSide(localChild(targetDir, name))
        const source = target && (direction === 'upload' ? await localSide(path) : await remote(path))
        if (source && target) found.push({ name, source, target })
      }
      return found
    })
  }

  private async remoteSide(connId: string, path: string): Promise<ConflictSide | null> {
    const sudo = this.sudo(connId)
    if (sudo) {
      const st = await sudo[0].stat(connId, sudo[1], path)
      return st && { isDir: st.isDir, size: st.size, mtime: st.mtime }
    }
    const sftp = await this.deps.getSftp(connId)
    const st = await statOrNull(sftp, path)
    return st && { isDir: st.isDirectory(), size: st.size, mtime: st.mtime * 1000 }
  }

  /**
   * Names in the target folder after the decisions of the user (null: skip). Items that exist without a decision
   * are confirmed first; returns null if the user declines.
   */
  private async targetNames(
    items: { path: string; name: string }[],
    options: TransferOptions,
    exists: (name: string) => Promise<boolean>,
    isDir: (path: string) => Promise<boolean>,
    ask: (names: string[]) => Promise<boolean>
  ): Promise<Map<string, string | null> | null> {
    const names = new Map<string, string | null>()
    const undecided: string[] = []
    for (const { path, name } of items) {
      names.set(path, name)
      const decision = Object.hasOwn(options.decisions ?? {}, name) ? options.decisions![name] : undefined
      if (decision === 'overwrite' || !(await exists(name))) continue
      if (decision === 'skip') names.set(path, null)
      else if (decision === 'rename') {
        const dir = await isDir(path)
        let n = 2
        while (await exists(numberedName(name, n, dir))) n++
        names.set(path, numberedName(name, n, dir))
      } else undecided.push(name)
    }
    return undecided.length > 0 && !(await ask(undecided)) ? null : names
  }

  private async outcome(results: Promise<TransferEvent>[]): Promise<Result> {
    const failed = (await Promise.all(results)).filter((e) => e.status === 'error')
    return failed.length ? { ok: false, error: failed.map((e) => `${e.name}: ${e.message ?? ''}`).join('\n') } : { ok: true, value: undefined }
  }

  async upload(connId: string, localPaths: string[], remoteDir: string, options: TransferOptions = {}): Promise<Result> {
    const names = await this.run(() =>
      this.targetNames(
        localPaths.map((path) => ({ path, name: basename(path) })),
        options,
        async (name) => !!(await this.remoteSide(connId, posix.join(remoteDir, name))),
        async (path) => !!(await localSide(path))?.isDir,
        (list) =>
          this.deps.confirm(
            list.length === 1 ? t('“{name}” already exists. Overwrite?', { name: list[0]! }) : t('{count} items already exist. Overwrite?', { count: list.length }),
            list.slice(0, 10).join('\n')
          )
      )
    )
    if (!names.ok) return names
    return this.outcome(
      [...(names.value ?? [])].flatMap(([local, name]) =>
        name === null
          ? []
          : [
              this.enqueue(connId, 'upload', name, remoteDir, posix.join(remoteDir, name), async (tr) => {
                this.setTotal(tr, await localSize(local, 0, tr.abort.signal))
                await this.uploadItem(await this.access(connId), tr, local, posix.join(remoteDir, name), 0, options)
              })
            ]
      )
    )
  }

  async download(connId: string, remotePaths: string[], localDir: string, options: TransferOptions = {}): Promise<Result> {
    const names = await this.run(() =>
      this.targetNames(
        remotePaths.map((path) => ({ path, name: posix.basename(path) })),
        options,
        async (name) => !!(await localSide(localChild(localDir, name))),
        async (path) => !!(await this.remoteSide(connId, path))?.isDir,
        (list) =>
          this.deps.confirm(
            list.length === 1
              ? t('“{name}” already exists locally. Overwrite?', { name: list[0]! })
              : t('{count} items already exist locally. Overwrite?', { count: list.length }),
            list.slice(0, 10).join('\n')
          )
      )
    )
    if (!names.ok) return names
    return this.outcome(
      [...(names.value ?? [])].flatMap(([remote, name]) =>
        name === null
          ? []
          : [
              this.enqueue(connId, 'download', name, localDir, remote, async (tr) => {
                const access = await this.access(connId)
                this.setTotal(tr, access.sudo ? await sudoSize(access.sudo, connId, remote, 0, tr.abort.signal) : await remoteSize(access.sftp, remote, 0, tr.abort.signal))
                await this.downloadItem(access, tr, remote, localChild(localDir, name), 0, options)
              })
            ]
      )
    )
  }

  /** Read again for every (re)start: the connection may be a new one, and sudo mode may have changed */
  private async access(connId: string): Promise<Access> {
    return { connId, sftp: await this.deps.getSftp(connId), sudo: this.sudo(connId) }
  }

  private async uploadItem(access: Access, tr: Transfer, local: string, remote: string, depth: number, options: TransferOptions): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    tr.abort.signal.throwIfAborted()
    const st = await fs.stat(local)
    if (st.isDirectory()) {
      await this.makeRemoteDir(access, remote)
      for (const name of await fs.readdir(local)) await this.uploadItem(access, tr, localJoin(local, name), posix.join(remote, name), depth + 1, options)
      return
    }
    if (!st.isFile()) return
    await this.file(tr, remote, { size: st.size, mtime: st.mtimeMs }, (unfinished) =>
      this.storeRemote(access, tr, local, remote, st, options.keepTimes ? st.mtimeMs : undefined, unfinished)
    )
  }

  private async makeRemoteDir({ connId, sftp, sudo }: Access, path: string): Promise<void> {
    if (sudo) return sudo[0].mkdir(connId, sudo[1], path, true)
    try {
      await p<void>((cb) => sftp.mkdir(path, cb))
    } catch (err) {
      // existiert schon als Ordner? dann ok
      if (!(await statOrNull(sftp, path).catch(() => null))?.isDirectory()) throw err
    }
  }

  private async storeRemote(
    { connId, sftp, sudo }: Access,
    tr: Transfer,
    local: string,
    remote: string,
    st: { size: number; mode: number },
    mtime: number | undefined,
    unfinished?: Unfinished
  ): Promise<void> {
    if (!sudo) {
      return writeRemoteFile(
        sftp,
        remote,
        tr.abort.signal,
        (path, mode, offset) => uploadFile(sftp, local, path, this.copyOptions(tr, st.size, mode ?? st.mode & 0o777, offset, mtime)),
        unfinished
      )
    }
    // Mit sudo: zuerst mit Benutzerrechten in eine temporäre Datei im Home-Verzeichnis, dann per `sudo cp`
    // ans Ziel. So gelangen nie Dateidaten und Passwort in denselben Datenstrom.
    const home = await p<string>((cb) => sftp.realpath('.', cb))
    const tmp = posix.join(home, `.linterm-upload-${crypto.randomUUID()}`)
    try {
      await uploadFile(sftp, local, tmp, this.copyOptions(tr, st.size, 0o600, 0, undefined))
      tr.abort.signal.throwIfAborted()
      await sudo[0].copyFrom(connId, sudo[1], tmp, remote)
      if (mtime !== undefined) await sudo[0].setTime(connId, sudo[1], remote, mtime)
    } finally {
      await tryUnlink(sftp, tmp)
    }
  }

  private async downloadItem(access: Access, tr: Transfer, remote: string, local: string, depth: number, options: TransferOptions): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    tr.abort.signal.throwIfAborted()
    const { connId, sftp, sudo } = access
    const st = await this.remoteFile(access, remote)
    if (st.isDir) {
      await fs.mkdir(local, { recursive: true })
      const names = sudo
        ? (await sudo[0].list(connId, sudo[1], remote)).map((e) => e.name)
        : (await p<FileEntryWithStats[]>((cb) => sftp.readdir(remote, cb))).map((e) => e.filename).filter((name) => name !== '.' && name !== '..')
      for (const name of names) await this.downloadItem(access, tr, posix.join(remote, name), localChild(local, name), depth + 1, options)
      return
    }
    if (!st.isFile) return
    await this.file(tr, local, st, (unfinished) => this.storeLocal(access, tr, remote, local, st, options.keepTimes ? st.mtime : undefined, unfinished))
  }

  private async remoteFile({ connId, sftp, sudo }: Access, path: string): Promise<{ isDir: boolean; isFile: boolean; size: number; mode: number; mtime: number }> {
    if (sudo) {
      const st = await sudo[0].stat(connId, sudo[1], path)
      if (!st) throw new Error(t('The file or folder does not exist.'))
      return st
    }
    const st = await p<Stats>((cb) => sftp.stat(path, cb))
    return { isDir: st.isDirectory(), isFile: st.isFile(), size: st.size, mode: st.mode, mtime: st.mtime * 1000 }
  }

  private storeLocal(
    { connId, sftp, sudo }: Access,
    tr: Transfer,
    remote: string,
    local: string,
    st: { size: number; mode: number },
    mtime: number | undefined,
    unfinished?: Unfinished
  ): Promise<void> {
    const mode = st.mode & 0o777 || 0o644
    if (!sudo) {
      return writeLocalFile(
        local,
        tr.abort.signal,
        (path, oldMode, offset) => downloadFile(sftp, remote, path, this.copyOptions(tr, st.size, oldMode ?? mode, offset, mtime)),
        unfinished
      )
    }
    return writeLocalFile(local, tr.abort.signal, async (path, oldMode) => {
      const { stdout, done } = await sudo[0].readStream(connId, sudo[1], remote)
      stdout.on('data', (chunk: Buffer) => this.progress(tr, chunk.length))
      await pipeline(stdout, createWriteStream(path, { mode: oldMode ?? mode }), { signal: tr.abort.signal })
      await done
      if (mtime !== undefined) await fs.utimes(path, new Date(), new Date(mtime)).catch(() => undefined)
    })
  }

  /* ---------------------------------------------------------------- */
  /* Editing in a local program                                       */
  /* ---------------------------------------------------------------- */

  /** Size and time of a remote file, to notice changes by others; null if it does not exist */
  remoteState(connId: string, path: string): Promise<ConflictSide | null> {
    return this.remoteSide(connId, path)
  }

  async fetchFile(connId: string, remote: string, local: string): Promise<void> {
    const event = await this.enqueue(connId, 'download', posix.basename(remote), dirname(local), remote, async (tr) => {
      const access = await this.access(connId)
      const st = await this.remoteFile(access, remote)
      if (!st.isFile) throw new Error(t('Only files can be edited.'))
      this.setTotal(tr, { bytes: st.size, files: 1 })
      // Private copy: the permissions of the file on the server do not apply here
      await this.file(tr, local, st, () => this.storeLocal(access, tr, remote, local, { size: st.size, mode: 0o600 }, undefined))
    })
    if (event.status !== 'done') throw new Error(event.message ?? t('Cancelled'))
  }

  async storeFile(connId: string, local: string, remote: string): Promise<void> {
    const event = await this.enqueue(connId, 'upload', posix.basename(remote), posix.dirname(remote), remote, async (tr) => {
      const st = await fs.stat(local)
      this.setTotal(tr, { bytes: st.size, files: 1 })
      const access = await this.access(connId)
      await this.file(tr, remote, { size: st.size, mtime: st.mtimeMs }, () => this.storeRemote(access, tr, local, remote, { size: st.size, mode: 0o644 }, undefined))
    })
    if (event.status !== 'done') throw new Error(event.message ?? t('Cancelled'))
  }

  /* ---------------------------------------------------------------- */
  /* Comparing and synchronizing folders                              */
  /* ---------------------------------------------------------------- */

  compare(connId: string, localDir: string, remoteDir: string): Promise<Result<CompareResult>> {
    return this.run(async () => {
      const access = await this.access(connId)
      let skipped = 0
      const count = (map: Map<string, FileInfo>): void => {
        if (map.size > COMPARE_MAX) throw new Error(t('The folders contain more than {count} files. Select smaller folders.', { count: COMPARE_MAX }))
      }
      const local = new Map<string, FileInfo>()
      const walkLocal = async (dir: string, rel: string, depth: number): Promise<void> => {
        if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
        for (const e of await fs.readdir(dir, { withFileTypes: true })) {
          const path = rel ? `${rel}/${e.name}` : e.name
          if (isTempName(e.name)) continue
          if (e.isDirectory()) await walkLocal(localJoin(dir, e.name), path, depth + 1)
          else if (e.isFile()) {
            const st = await fs.stat(localJoin(dir, e.name))
            local.set(path, { size: st.size, mtime: st.mtimeMs })
            count(local)
          } else skipped++
        }
      }
      const remote = new Map<string, FileInfo>()
      const walkRemote = async (dir: string, rel: string, depth: number): Promise<void> => {
        if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
        for (const e of await this.remoteChildren(access, dir)) {
          if (isTempName(e.name)) continue
          const path = rel ? `${rel}/${e.name}` : e.name
          try {
            localChild(localDir, e.name)
          } catch {
            // Cannot be stored on this computer, e.g. "a:b" on Windows
            skipped++
            continue
          }
          if (e.kind === 'dir') await walkRemote(posix.join(dir, e.name), path, depth + 1)
          else if (e.kind === 'file') {
            remote.set(path, { size: e.size, mtime: e.mtime })
            count(remote)
          } else skipped++
        }
      }
      await Promise.all([walkLocal(localDir, '', 0), walkRemote(remoteDir, '', 0)])
      return { ...compareFiles(local, remote), skipped }
    })
  }

  private async remoteChildren({ connId, sftp, sudo }: Access, dir: string): Promise<{ name: string; kind: 'dir' | 'file' | 'other'; size: number; mtime: number }[]> {
    const kind = (mode: number): 'dir' | 'file' | 'other' => ((mode & S_IFMT) === S_IFDIR ? 'dir' : (mode & S_IFMT) === S_IFREG ? 'file' : 'other')
    if (sudo) return (await sudo[0].list(connId, sudo[1], dir)).map((e) => ({ name: e.name, kind: kind(e.mode), size: e.size, mtime: e.mtime }))
    return (await p<FileEntryWithStats[]>((cb) => sftp.readdir(dir, cb)))
      .filter((e) => e.filename !== '.' && e.filename !== '..')
      .map((e) => ({ name: e.filename, kind: kind(e.attrs.mode ?? 0), size: e.attrs.size ?? 0, mtime: (e.attrs.mtime ?? 0) * 1000 }))
  }

  /** Carries out what the user confirmed in the preview; every direction is one transfer in the list */
  async sync(connId: string, localDir: string, remoteDir: string, items: SyncItem[]): Promise<Result> {
    const of = (action: SyncItem['action']): { local: string; remote: string }[] =>
      items.filter((i) => i.action === action).map((i) => ({ local: localPathIn(localDir, i.path), remote: posix.join(remoteDir, i.path) }))
    let up, down, dropLocal, dropRemote
    try {
      up = of('upload')
      down = of('download')
      dropLocal = of('deleteLocal')
      dropRemote = of('deleteRemote')
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
    const options: TransferOptions = { keepTimes: true }
    const jobs: Promise<TransferEvent>[] = []
    if (up.length > 0) {
      jobs.push(
        this.enqueue(connId, 'upload', basename(localDir) || localDir, remoteDir, remoteDir, async (tr) => {
          let bytes = 0
          for (const { local } of up) bytes += (await fs.stat(local)).size
          this.setTotal(tr, { bytes, files: up.length })
          const access = await this.access(connId)
          const made = new Set([remoteDir])
          const make = async (dir: string): Promise<void> => {
            if (made.has(dir)) return
            await make(posix.dirname(dir))
            await this.makeRemoteDir(access, dir)
            made.add(dir)
          }
          for (const { local, remote } of up) {
            await make(posix.dirname(remote))
            await this.uploadItem(access, tr, local, remote, 0, options)
          }
        })
      )
    }
    if (down.length > 0) {
      jobs.push(
        this.enqueue(connId, 'download', posix.basename(remoteDir) || '/', localDir, remoteDir, async (tr) => {
          const access = await this.access(connId)
          let bytes = 0
          for (const { remote } of down) bytes += (await this.remoteFile(access, remote)).size
          this.setTotal(tr, { bytes, files: down.length })
          for (const { local, remote } of down) {
            await fs.mkdir(dirname(local), { recursive: true })
            await this.downloadItem(access, tr, remote, local, 0, options)
          }
        })
      )
    }
    const copied = await this.outcome(jobs)
    // Nothing is deleted after a failed copy
    if (!copied.ok) return copied
    if ((await Promise.all(jobs)).some((e) => e.status !== 'done')) return copied
    if (dropRemote.length > 0) {
      const r = await this.remove(connId, dropRemote.map((i) => i.remote))
      if (!r.ok) return r
    }
    return this.run(async () => {
      for (const { local } of dropLocal) await this.deps.trash(local)
    })
  }
}

function sortEntries(entries: RemoteEntry[]): RemoteEntry[] {
  return entries.sort((a, b) =>
    a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  )
}

const addSize = (sum: TreeSize, add: TreeSize): void => {
  sum.bytes += add.bytes
  sum.files += add.files
}

/** Size of everything inside; parts that cannot be read count as empty, their transfer reports the error */
async function treeSize(children: string[], size: (path: string) => Promise<TreeSize>, signal: AbortSignal): Promise<TreeSize> {
  const sum: TreeSize = { bytes: 0, files: 0 }
  for (const path of children) {
    signal.throwIfAborted()
    addSize(sum, await size(path).catch(() => ({ bytes: 0, files: 0 })))
  }
  signal.throwIfAborted()
  return sum
}

async function sudoSize([sudoFs, pw]: [SudoFs, string], connId: string, path: string, depth: number, signal: AbortSignal): Promise<TreeSize> {
  if (depth > MAX_DEPTH) return { bytes: 0, files: 0 }
  const st = await sudoFs.stat(connId, pw, path)
  if (!st) throw new Error(t('The file or folder does not exist.'))
  if (!st.isDir) return st.isFile ? { bytes: st.size, files: 1 } : { bytes: 0, files: 0 }
  const children = (await sudoFs.list(connId, pw, path)).map((e) => e.path)
  return treeSize(children, (child) => sudoSize([sudoFs, pw], connId, child, depth + 1, signal), signal)
}

async function localSize(path: string, depth: number, signal: AbortSignal): Promise<TreeSize> {
  if (depth > MAX_DEPTH) return { bytes: 0, files: 0 }
  const st = await fs.stat(path)
  if (st.isFile()) return { bytes: st.size, files: 1 }
  if (!st.isDirectory()) return { bytes: 0, files: 0 }
  const children = (await fs.readdir(path)).map((name) => localJoin(path, name))
  return treeSize(children, (child) => localSize(child, depth + 1, signal), signal)
}

async function remoteSize(sftp: SFTPWrapper, path: string, depth: number, signal: AbortSignal): Promise<TreeSize> {
  if (depth > MAX_DEPTH) return { bytes: 0, files: 0 }
  const st = await p<Stats>((cb) => sftp.stat(path, cb))
  if (st.isFile()) return { bytes: st.size, files: 1 }
  if (!st.isDirectory()) return { bytes: 0, files: 0 }
  const items = await p<FileEntryWithStats[]>((cb) => sftp.readdir(path, cb))
  const children = items.filter((i) => i.filename !== '.' && i.filename !== '..').map((i) => posix.join(path, i.filename))
  return treeSize(children, (child) => remoteSize(sftp, child, depth + 1, signal), signal)
}
