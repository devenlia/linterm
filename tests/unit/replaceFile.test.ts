import { createReadStream, createWriteStream, mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SFTPWrapper } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeLocalFile, writeRemoteFile } from '../../src/main/sftp/replaceFile'

type Cb = (err: unknown, value?: unknown) => void

/** SFTP on a local folder. `otherOwner`: files belong to someone else; `posixRename`: OpenSSH extension available */
function fakeSftp(opts: { posixRename?: boolean; otherOwner?: string } = {}): SFTPWrapper {
  const done = (promise: Promise<unknown>, cb: Cb): void =>
    void promise.then(
      (v) => cb(null, v),
      (e: NodeJS.ErrnoException) => cb(Object.assign(e, { code: e.code === 'ENOENT' ? 2 : 4 }))
    )
  return {
    stat: (path: string, cb: Cb) =>
      done(
        fs.stat(path).then((st) => (path === opts.otherOwner ? Object.assign(st, { uid: st.uid + 1 }) : st)),
        cb
      ),
    realpath: (path: string, cb: Cb) => done(fs.realpath(path), cb),
    open: (path: string, flags: string, mode: number, cb: Cb) => done(fs.open(path, flags, mode).then((h) => h.close()), cb),
    close: (_h: unknown, cb: Cb) => cb(null),
    chown: (_p: string, _u: number, _g: number, cb: Cb) => cb(new Error('not permitted')),
    chmod: (path: string, mode: number, cb: Cb) => done(fs.chmod(path, mode), cb),
    unlink: (path: string, cb: Cb) => done(fs.unlink(path), cb),
    rename: (from: string, to: string, cb: Cb) =>
      done(
        fs.access(to).then(
          () => Promise.reject(new Error('exists')),
          () => fs.rename(from, to)
        ),
        cb
      ),
    ext_openssh_rename: (from: string, to: string, cb: Cb) => {
      if (!opts.posixRename) throw new Error('Server does not support this extended request')
      done(fs.rename(from, to), cb)
    },
    createReadStream: (path: string) => createReadStream(path),
    createWriteStream: (path: string) => createWriteStream(path)
  } as unknown as SFTPWrapper
}

describe('replacing files', () => {
  let dir: string
  let file: string
  const signal = new AbortController().signal
  const good = (path: string): Promise<void> => fs.writeFile(path, 'new')
  const failing = async (path: string): Promise<void> => {
    await fs.writeFile(path, 'hal')
    throw new Error('connection lost')
  }

  beforeEach(async () => {
    dir = await fs.realpath(mkdtempSync(join(tmpdir(), 'linterm-replace-')))
    file = join(dir, 'file.txt')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const content = (): Promise<string> => fs.readFile(file, 'utf8')

  it('removes an unfinished new file', async () => {
    await expect(writeRemoteFile(fakeSftp(), file, signal, failing)).rejects.toThrow('connection lost')
    await expect(writeLocalFile(file, signal, failing)).rejects.toThrow('connection lost')
    expect(await fs.readdir(dir)).toEqual([])
  })

  // The paths of the server are POSIX paths, so the fake server needs a POSIX file system
  describe.skipIf(process.platform === 'win32')('on the server', () => {
    it.each([true, false])('replaces an existing file and keeps it on failure (rename extension: %s)', async (posixRename) => {
      const sftp = fakeSftp({ posixRename })
      await fs.writeFile(file, 'old')
      await expect(writeRemoteFile(sftp, file, signal, failing)).rejects.toThrow('connection lost')
      expect(await content()).toBe('old')
      await writeRemoteFile(sftp, file, signal, good)
      expect(await content()).toBe('new')
      expect(await fs.readdir(dir)).toEqual(['file.txt'])
    })

    it('writes a file of another owner in place and restores it on failure', async () => {
      const sftp = fakeSftp({ posixRename: true, otherOwner: file })
      await fs.writeFile(file, 'old')
      const inode = (await fs.stat(file)).ino
      await expect(writeRemoteFile(sftp, file, signal, failing)).rejects.toThrow('connection lost')
      expect(await content()).toBe('old')
      await writeRemoteFile(sftp, file, signal, good)
      expect(await content()).toBe('new')
      expect((await fs.stat(file)).ino).toBe(inode)
      expect(await fs.readdir(dir)).toEqual(['file.txt'])
    })

    it('keeps a symbolic link and replaces the file it points to', async () => {
      await fs.writeFile(file, 'old')
      const link = join(dir, 'link')
      await fs.symlink(file, link)
      await writeRemoteFile(fakeSftp({ posixRename: true }), link, signal, good)
      expect((await fs.lstat(link)).isSymbolicLink()).toBe(true)
      expect(await content()).toBe('new')
    })
  })

  it('replaces an existing local file and keeps it on failure', async () => {
    await fs.writeFile(file, 'old')
    await expect(writeLocalFile(file, signal, failing)).rejects.toThrow('connection lost')
    expect(await content()).toBe('old')
    await writeLocalFile(file, signal, good)
    expect(await content()).toBe('new')
    expect(await fs.readdir(dir)).toEqual(['file.txt'])
  })
})
