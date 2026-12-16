import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import { basename, join as localJoin } from 'node:path'
import { posix, win32 } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import type { RemoteEntry, Result, TransferDirection, TransferEvent } from '@shared/types'
import { describeError } from '../ssh/SshManager'
import type { SudoFs } from './SudoFs'
import { t } from '@shared/i18n'
import { isWindowsReservedName } from '@shared/sessionLog'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000
const MAX_DEPTH = 32

interface Transfer {
  event: TransferEvent
  abort: AbortController
  lastEmit: number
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

export class SftpService {
  private readonly transfers = new Map<string, Transfer>()

  constructor(
    private readonly deps: {
      getSftp(connId: string): Promise<SFTPWrapper>
      onTransfer(e: TransferEvent): void
      confirm(message: string, detail: string): Promise<boolean>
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

  /* ---------------------------------------------------------------- */
  /* Übertragungen                                                    */
  /* ---------------------------------------------------------------- */

  cancel(id: string): void {
    this.transfers.get(id)?.abort.abort()
  }

  cancelAllFor(connId: string): void {
    for (const tr of this.transfers.values()) if (tr.event.connId === connId) tr.abort.abort()
  }

  private startTransfer(connId: string, direction: TransferDirection, name: string, total: number): Transfer {
    const tr: Transfer = {
      event: { id: crypto.randomUUID(), connId, direction, name, bytes: 0, total, status: 'running' },
      abort: new AbortController(),
      lastEmit: 0
    }
    this.transfers.set(tr.event.id, tr)
    this.deps.onTransfer({ ...tr.event })
    return tr
  }

  private progress(tr: Transfer, delta: number): void {
    tr.event.bytes += delta
    const now = Date.now()
    if (now - tr.lastEmit > 120) {
      tr.lastEmit = now
      this.deps.onTransfer({ ...tr.event })
    }
  }

  private finish(tr: Transfer, err?: unknown): void {
    if (err === undefined) tr.event.status = 'done'
    else if (tr.abort.signal.aborted) tr.event.status = 'cancelled'
    else {
      tr.event.status = 'error'
      tr.event.message = sftpMessage(err)
    }
    this.transfers.delete(tr.event.id)
    this.deps.onTransfer({ ...tr.event })
  }

  async upload(connId: string, localPaths: string[], remoteDir: string): Promise<Result> {
    let sftp: SFTPWrapper
    try {
      sftp = await this.deps.getSftp(connId)
    } catch (err) {
      return { ok: false, error: sftpMessage(err) }
    }
    const sudo = this.sudo(connId)
    // Überschreiben bestätigen lassen
    const existing: string[] = []
    for (const local of localPaths) {
      const target = posix.join(remoteDir, basename(local))
      const exists = sudo
        ? !!(await sudo[0].stat(connId, sudo[1], target).catch(() => null))
        : await p<Stats>((cb) => sftp.stat(target, cb)).then(
            () => true,
            () => false
          )
      if (exists) existing.push(basename(local))
    }
    if (existing.length > 0) {
      const ok = await this.deps.confirm(
        existing.length === 1 ? t('“{name}” already exists. Overwrite?', { name: existing[0]! }) : t('{count} items already exist. Overwrite?', { count: existing.length }),
        existing.slice(0, 10).join('\n')
      )
      if (!ok) return { ok: true, value: undefined }
    }

    const errors: string[] = []
    await Promise.all(
      localPaths.map(async (local) => {
        let total: number
        try {
          total = await localSize(local, 0)
        } catch (err) {
          errors.push(`${basename(local)}: ${describeError(err)}`)
          return
        }
        const tr = this.startTransfer(connId, 'upload', basename(local), total)
        try {
          if (sudo) await this.uploadItemSudo(sftp, sudo, connId, tr, local, posix.join(remoteDir, basename(local)), 0)
          else await this.uploadItem(sftp, tr, local, posix.join(remoteDir, basename(local)), 0)
          this.finish(tr)
        } catch (err) {
          this.finish(tr, err)
          if (!tr.abort.signal.aborted) errors.push(`${basename(local)}: ${sftpMessage(err)}`)
        }
      })
    )
    return errors.length ? { ok: false, error: errors.join('\n') } : { ok: true, value: undefined }
  }

  private async uploadItem(sftp: SFTPWrapper, tr: Transfer, local: string, remote: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    tr.abort.signal.throwIfAborted()
    const st = await fs.stat(local)
    if (st.isDirectory()) {
      try {
        await p<void>((cb) => sftp.mkdir(remote, cb))
      } catch (err) {
        // existiert schon als Ordner? dann ok
        const rs = await p<Stats>((cb) => sftp.stat(remote, cb)).catch(() => null)
        if (!rs?.isDirectory()) throw err
      }
      for (const name of await fs.readdir(local)) {
        await this.uploadItem(sftp, tr, localJoin(local, name), posix.join(remote, name), depth + 1)
      }
      return
    }
    if (!st.isFile()) return
    const read = createReadStream(local)
    read.on('data', (chunk) => this.progress(tr, chunk.length))
    const write = sftp.createWriteStream(remote, { mode: st.mode & 0o777 })
    try {
      await pipeline(read, write, { signal: tr.abort.signal })
    } catch (err) {
      await p<void>((cb) => sftp.unlink(remote, cb)).catch(() => undefined)
      throw err
    }
  }

  /**
   * Hochladen mit sudo: zuerst mit Benutzerrechten in eine temporäre Datei im Home-Verzeichnis,
   * dann per `sudo cp` ans Ziel. So gelangen nie Dateidaten und Passwort in denselben Datenstrom.
   */
  private async uploadItemSudo(
    sftp: SFTPWrapper,
    [sudoFs, pw]: [SudoFs, string],
    connId: string,
    tr: Transfer,
    local: string,
    remote: string,
    depth: number
  ): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    tr.abort.signal.throwIfAborted()
    const st = await fs.stat(local)
    if (st.isDirectory()) {
      await sudoFs.mkdir(connId, pw, remote, true)
      for (const name of await fs.readdir(local)) {
        await this.uploadItemSudo(sftp, [sudoFs, pw], connId, tr, localJoin(local, name), posix.join(remote, name), depth + 1)
      }
      return
    }
    if (!st.isFile()) return
    const home = await p<string>((cb) => sftp.realpath('.', cb))
    const tmp = posix.join(home, `.linterm-upload-${crypto.randomUUID()}`)
    try {
      const read = createReadStream(local)
      read.on('data', (chunk) => this.progress(tr, chunk.length))
      await pipeline(read, sftp.createWriteStream(tmp, { mode: 0o600 }), { signal: tr.abort.signal })
      await sudoFs.copyFrom(connId, pw, tmp, remote)
    } finally {
      await p<void>((cb) => sftp.unlink(tmp, cb)).catch(() => undefined)
    }
  }

  async download(connId: string, remotePaths: string[], localDir: string): Promise<Result> {
    let sftp: SFTPWrapper
    try {
      sftp = await this.deps.getSftp(connId)
    } catch (err) {
      return { ok: false, error: sftpMessage(err) }
    }
    const sudo = this.sudo(connId)
    const existing: string[] = []
    for (const remote of remotePaths) {
      try {
        await fs.access(localChild(localDir, posix.basename(remote)))
        existing.push(posix.basename(remote))
      } catch {
        /* existiert nicht */
      }
    }
    if (existing.length > 0) {
      const ok = await this.deps.confirm(
        existing.length === 1 ? t('“{name}” already exists locally. Overwrite?', { name: existing[0]! }) : t('{count} items already exist locally. Overwrite?', { count: existing.length }),
        existing.slice(0, 10).join('\n')
      )
      if (!ok) return { ok: true, value: undefined }
    }

    const errors: string[] = []
    await Promise.all(
      remotePaths.map(async (remote) => {
        const name = posix.basename(remote)
        let total: number
        try {
          total = sudo ? await sudoSize(sudo, connId, remote, 0) : await remoteSize(sftp, remote, 0)
        } catch (err) {
          errors.push(`${name}: ${sftpMessage(err)}`)
          return
        }
        let local: string
        try {
          local = localChild(localDir, name)
        } catch (err) {
          errors.push((err as Error).message)
          return
        }
        const tr = this.startTransfer(connId, 'download', name, total)
        try {
          if (sudo) await this.downloadItemSudo(sudo, connId, tr, remote, local, 0)
          else await this.downloadItem(sftp, tr, remote, local, 0)
          this.finish(tr)
        } catch (err) {
          this.finish(tr, err)
          if (!tr.abort.signal.aborted) errors.push(`${name}: ${sftpMessage(err)}`)
        }
      })
    )
    return errors.length ? { ok: false, error: errors.join('\n') } : { ok: true, value: undefined }
  }

  private async downloadItemSudo(
    [sudoFs, pw]: [SudoFs, string],
    connId: string,
    tr: Transfer,
    remote: string,
    local: string,
    depth: number
  ): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    tr.abort.signal.throwIfAborted()
    const st = await sudoFs.stat(connId, pw, remote)
    if (!st) throw new Error(t('The file or folder does not exist.'))
    if (st.isDir) {
      await fs.mkdir(local, { recursive: true })
      for (const e of await sudoFs.list(connId, pw, remote)) {
        await this.downloadItemSudo([sudoFs, pw], connId, tr, e.path, localChild(local, e.name), depth + 1)
      }
      return
    }
    if (!st.isFile) return
    const { stdout, done } = await sudoFs.readStream(connId, pw, remote)
    stdout.on('data', (chunk: Buffer) => this.progress(tr, chunk.length))
    try {
      await pipeline(stdout, createWriteStream(local, { mode: st.mode & 0o777 || 0o644 }), { signal: tr.abort.signal })
      await done
    } catch (err) {
      await fs.unlink(local).catch(() => undefined)
      throw err
    }
  }

  private async downloadItem(sftp: SFTPWrapper, tr: Transfer, remote: string, local: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH) throw new Error(t('The folder structure is nested too deeply.'))
    tr.abort.signal.throwIfAborted()
    const st = await p<Stats>((cb) => sftp.stat(remote, cb))
    if (st.isDirectory()) {
      await fs.mkdir(local, { recursive: true })
      const items = await p<FileEntryWithStats[]>((cb) => sftp.readdir(remote, cb))
      for (const item of items) {
        if (item.filename === '.' || item.filename === '..') continue
        await this.downloadItem(sftp, tr, posix.join(remote, item.filename), localChild(local, item.filename), depth + 1)
      }
      return
    }
    if (!st.isFile()) return
    const read = sftp.createReadStream(remote)
    read.on('data', (chunk: Buffer) => this.progress(tr, chunk.length))
    const write = createWriteStream(local, { mode: st.mode & 0o777 || 0o644 })
    try {
      await pipeline(read, write, { signal: tr.abort.signal })
    } catch (err) {
      await fs.unlink(local).catch(() => undefined)
      throw err
    }
  }
}

function sortEntries(entries: RemoteEntry[]): RemoteEntry[] {
  return entries.sort((a, b) =>
    a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  )
}

async function sudoSize([sudoFs, pw]: [SudoFs, string], connId: string, path: string, depth: number): Promise<number> {
  if (depth > MAX_DEPTH) return 0
  const st = await sudoFs.stat(connId, pw, path)
  if (!st) throw new Error(t('The file or folder does not exist.'))
  if (!st.isDir) return st.isFile ? st.size : 0
  let sum = 0
  for (const e of await sudoFs.list(connId, pw, path)) sum += await sudoSize([sudoFs, pw], connId, e.path, depth + 1).catch(() => 0)
  return sum
}

async function localSize(path: string, depth: number): Promise<number> {
  if (depth > MAX_DEPTH) return 0
  const st = await fs.stat(path)
  if (st.isFile()) return st.size
  if (!st.isDirectory()) return 0
  let sum = 0
  for (const name of await fs.readdir(path)) {
    sum += await localSize(localJoin(path, name), depth + 1).catch(() => 0)
  }
  return sum
}

async function remoteSize(sftp: SFTPWrapper, path: string, depth: number): Promise<number> {
  if (depth > MAX_DEPTH) return 0
  const st = await p<Stats>((cb) => sftp.stat(path, cb))
  if (st.isFile()) return st.size
  if (!st.isDirectory()) return 0
  let sum = 0
  const items = await p<FileEntryWithStats[]>((cb) => sftp.readdir(path, cb))
  for (const item of items) {
    if (item.filename === '.' || item.filename === '..') continue
    sum += await remoteSize(sftp, posix.join(path, item.filename), depth + 1).catch(() => 0)
  }
  return sum
}
