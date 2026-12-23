import { promises as fs } from 'node:fs'
import type { SFTPWrapper } from 'ssh2'

/**
 * Copies one file between this computer and the server with several requests at the same time.
 * One request after the other would be limited to one block per round trip, which is slow on distant servers.
 */

const CHUNK = 32 * 1024
const MAX_REQUESTS = 32
const SFTP_EOF = 1

export interface CopyOptions {
  signal: AbortSignal
  /** Permissions of the written file; undefined: default of the system */
  mode?: number
  /** Continue a file that was written up to this position */
  offset?: number
  /** Expected size, only used to choose the number of requests */
  size: number
  /** Modification time to set, in milliseconds */
  mtime?: number
  onBytes(count: number): void
  /** Everything before `position` has been written */
  onWritten?(position: number): void
}

function call<T>(fn: (cb: (err: Error | null | undefined, value?: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => fn((err, value) => (err ? reject(err) : resolve(value as T))))
}

/** Rejects as soon as the transfer is cancelled, also when the server no longer answers */
function abortable(signal: AbortSignal): { race<T>(p: Promise<T>): Promise<T>; end(): void } {
  let onAbort = (): void => undefined
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason as Error)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  aborted.catch(() => undefined)
  return { race: (p) => Promise.race([p, aborted]), end: () => signal.removeEventListener('abort', onAbort) }
}

/** Opens a file on the server. A handle that arrives after the transfer was stopped is closed again. */
async function openRemote(sftp: SFTPWrapper, path: string, flags: 'r' | 'r+' | 'w', signal: AbortSignal, mode?: number): Promise<Buffer> {
  const opening = call<Buffer>((cb) => (mode === undefined ? sftp.open(path, flags, cb) : sftp.open(path, flags, { mode }, cb)))
  const { race, end } = abortable(signal)
  try {
    return await race(opening)
  } catch (err) {
    opening.then((handle) => sftp.close(handle, () => undefined)).catch(() => undefined)
    throw err
  } finally {
    end()
  }
}

/** `read` returns 0 at the end of the file */
export async function copyBlocks(
  read: (buffer: Buffer, position: number) => Promise<number>,
  write: (buffer: Buffer, position: number) => Promise<void>,
  opts: Pick<CopyOptions, 'signal' | 'offset' | 'size' | 'onBytes' | 'onWritten'>
): Promise<void> {
  const start = opts.offset ?? 0
  const requests = Math.min(MAX_REQUESTS, Math.max(1, Math.ceil((opts.size - start) / CHUNK) + 1))
  const { race, end } = abortable(opts.signal)
  /** Blocks written ahead of `written`: position → length */
  const ahead = new Map<number, number>()
  let next = start
  let written = start
  let stop = false

  const worker = async (): Promise<void> => {
    try {
      while (!stop) {
        opts.signal.throwIfAborted()
        const position = next
        next += CHUNK
        const buffer = Buffer.allocUnsafe(CHUNK)
        let filled = 0
        while (filled < CHUNK) {
          const n = await race(read(buffer.subarray(filled), position + filled))
          if (n === 0) {
            stop = true
            break
          }
          filled += n
        }
        if (filled === 0) return
        await race(write(buffer.subarray(0, filled), position))
        opts.onBytes(filled)
        ahead.set(position, filled)
        for (let n = ahead.get(written); n !== undefined; n = ahead.get(written)) {
          ahead.delete(written)
          written += n
        }
        opts.onWritten?.(written)
      }
    } catch (err) {
      stop = true
      throw err
    }
  }
  try {
    const results = await Promise.allSettled(Array.from({ length: requests }, worker))
    const failed = results.find((r) => r.status === 'rejected')
    if (failed) throw failed.reason
  } finally {
    end()
  }
}

const remoteRead =
  (sftp: SFTPWrapper, handle: Buffer) =>
  (buffer: Buffer, position: number): Promise<number> =>
    new Promise((resolve, reject) =>
      sftp.read(handle, buffer, 0, buffer.length, position, (err, n) => {
        if (!err) resolve(n)
        else if ((err as { code?: unknown }).code === SFTP_EOF) resolve(0)
        else reject(err)
      })
    )

async function writeAll(file: fs.FileHandle, buffer: Buffer, position: number): Promise<void> {
  let done = 0
  while (done < buffer.length) done += (await file.write(buffer, done, buffer.length - done, position + done)).bytesWritten
}

export async function uploadFile(sftp: SFTPWrapper, local: string, remote: string, opts: CopyOptions): Promise<void> {
  const file = await fs.open(local, 'r')
  try {
    const handle = await openRemote(sftp, remote, opts.offset ? 'r+' : 'w', opts.signal, opts.mode ?? 0o666)
    const close = (): Promise<void> => call<void>((cb) => sftp.close(handle, cb))
    try {
      // The server applies its umask when it creates a file. Without permission to change it, the mode stays as it is
      if (opts.mode !== undefined) await call<void>((cb) => sftp.fchmod(handle, opts.mode!, cb)).catch(() => undefined)
      await copyBlocks(
        async (buffer, position) => (await file.read(buffer, 0, buffer.length, position)).bytesRead,
        (buffer, position) => call<void>((cb) => sftp.write(handle, buffer, 0, buffer.length, position, cb)),
        opts
      )
    } catch (err) {
      // Not awaited: the connection may be gone
      close().catch(() => undefined)
      throw err
    }
    await close()
  } finally {
    await file.close()
  }
  if (opts.mtime !== undefined) {
    const seconds = Math.floor(opts.mtime / 1000)
    await call<void>((cb) => sftp.utimes(remote, seconds, seconds, cb)).catch(() => undefined)
  }
}

export async function downloadFile(sftp: SFTPWrapper, remote: string, local: string, opts: CopyOptions): Promise<void> {
  const handle = await openRemote(sftp, remote, 'r', opts.signal)
  try {
    const file = await fs.open(local, opts.offset ? 'r+' : 'w', opts.mode ?? 0o666)
    try {
      await copyBlocks(remoteRead(sftp, handle), (buffer, position) => writeAll(file, buffer, position), opts)
    } finally {
      await file.close()
    }
  } finally {
    call<void>((cb) => sftp.close(handle, cb)).catch(() => undefined)
  }
  if (opts.mtime !== undefined) await fs.utimes(local, new Date(), new Date(opts.mtime)).catch(() => undefined)
}
