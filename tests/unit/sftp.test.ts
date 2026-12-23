import { mkdirSync, mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SFTPWrapper } from 'ssh2'
import type { RemoteEntry } from '@shared/types'
import { localChild, SftpService } from '../../src/main/sftp/SftpService'
import type { SudoFs } from '../../src/main/sftp/SudoFs'

describe('localChild', () => {
  it('erlaubt normale Dateinamen', () => {
    expect(localChild('/dl', 'bericht.txt', 'linux')).toBe('/dl/bericht.txt')
    expect(localChild('/dl', '.bashrc', 'linux')).toBe('/dl/.bashrc')
    expect(localChild('/dl', '..hidden', 'linux')).toBe('/dl/..hidden')
    // unter Linux/macOS sind ":" und "\" gültige Zeichen in Dateinamen
    expect(localChild('/dl', '12:30.log', 'linux')).toBe('/dl/12:30.log')
    expect(localChild('/dl', 'a\\b', 'darwin')).toBe('/dl/a\\b')
    expect(localChild('C:\\dl', 'bericht.txt', 'win32')).toBe('C:\\dl\\bericht.txt')
    expect(localChild('C:\\dl', 'console.txt', 'win32')).toBe('C:\\dl\\console.txt')
    // Device names only matter on Windows
    expect(localChild('/dl', 'CON', 'linux')).toBe('/dl/CON')
  })

  it.each(['', '.', '..', '../x', '../../.bashrc', 'a/../../x', '/etc/passwd', 'a/b', 'x\0y'])(
    'lehnt %j unter Linux ab',
    (name) => {
      expect(() => localChild('/dl', name, 'linux')).toThrow(/unsafe file name/)
    }
  )

  it.each([
    '..\\x',
    '..\\..\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\x.bat',
    'a\\..\\..\\x',
    'C:\\Windows\\x.dll',
    'C:x',
    'datei.txt:stream',
    '.. ',
    '...',
    'name.',
    '../x',
    'CON',
    'nul.txt',
    'COM1.log',
    'lpt9',
    'aux .txt',
    'a<b',
    'a|b',
    'a?b',
    'a*b',
    'a"b',
    'a\u0001b'
  ])('lehnt %j unter Windows ab', (name) => {
    expect(() => localChild('C:\\dl', name, 'win32')).toThrow(/unsafe file name/)
  })

  it('Ergebnis liegt immer direkt im Zielordner', () => {
    for (const [p, platform] of [[posix, 'linux'], [win32, 'win32']] as const) {
      const dir = platform === 'win32' ? 'C:\\dl' : '/dl'
      for (const name of ['a', 'b.c', 'x y', 'ü']) {
        expect(p.dirname(localChild(dir, name, platform))).toBe(dir)
      }
    }
  })
})

/* ---------------------------------------------------------------- */
/* Download von einem bösartigen Server                             */
/* ---------------------------------------------------------------- */

/** Namen, mit denen ein bösartiger Server aus dem Zielordner ausbrechen will */
const EVIL_NAMES = ['../escaped.txt', '../../escaped2.txt', 'sub/../../escaped3.txt']
const PAYLOAD = 'PWNED'

let dir: string
let target: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'linterm-sftp-'))
  target = join(dir, 'deep', 'download')
  mkdirSync(target, { recursive: true })
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** Alle Dateien unter `root` (relativ), rekursiv */
async function listFiles(root: string): Promise<string[]> {
  const out: string[] = []
  for (const e of await fs.readdir(root, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(posix.normalize(join(e.parentPath, e.name).slice(root.length + 1).replaceAll('\\', '/')))
  }
  return out.sort()
}

const fileStats = (size: number) => ({ isDirectory: () => false, isFile: () => true, size, mode: 0o100644 })
const dirStats = { isDirectory: () => true, isFile: () => false, size: 0, mode: 0o040755 }

/** Every file on the fake server has this content */
const payloadFile = {
  open: (_path: string, _flags: string, cb: (err: Error | null, handle?: Buffer) => void) => cb(null, Buffer.from('h')),
  read: (_h: Buffer, buffer: Buffer, off: number, len: number, position: number, cb: (err: Error | null, n?: number) => void) =>
    cb(null, Buffer.from(PAYLOAD).subarray(position, position + len).copy(buffer, off)),
  close: (_h: Buffer, cb: (err: Error | null) => void) => cb(null)
}

/** SFTP-Gegenstelle: "/evil" ist ein Ordner mit einer harmlosen Datei und bösartigen Namen. */
function evilSftp(): SFTPWrapper {
  const fake = {
    stat: (path: string, cb: (err: Error | null, st?: unknown) => void) =>
      cb(null, path === '/evil' ? dirStats : fileStats(PAYLOAD.length)),
    readdir: (path: string, cb: (err: Error | null, list?: unknown) => void) =>
      cb(
        null,
        path === '/evil'
          ? ['ok.txt', ...EVIL_NAMES].map((filename) => ({ filename, longname: filename, attrs: fileStats(PAYLOAD.length) }))
          : []
      ),
    ...payloadFile
  }
  return fake as unknown as SFTPWrapper
}

/** sudo-Gegenstelle mit denselben Namen (Dateibrowser im sudo-Modus) */
function evilSudoFs(): SudoFs {
  const fake = {
    stat: async (_c: string, _pw: string, path: string) =>
      path === '/evil' ? { isDir: true, isFile: false, size: 0, mode: 0o755, mtime: 0 } : { isDir: false, isFile: true, size: PAYLOAD.length, mode: 0o644, mtime: 0 },
    list: async (_c: string, _pw: string, path: string): Promise<RemoteEntry[]> =>
      path === '/evil'
        ? ['ok.txt', ...EVIL_NAMES].map((name) => ({ name, path: posix.join(path, name), isDir: false, isLink: false, size: PAYLOAD.length, mtime: 0, mode: 0o100644 }))
        : [],
    readStream: async () => ({ stdout: Readable.from([Buffer.from(PAYLOAD)]), done: Promise.resolve() })
  }
  return fake as unknown as SudoFs
}

describe('SftpService.download mit bösartigen Dateinamen', () => {
  it.each([
    ['SFTP', false],
    ['sudo', true]
  ])('schreibt nie außerhalb des Zielordners (%s)', async (_label, sudo) => {
    const sftp = new SftpService({
      getSftp: async () => evilSftp(),
      onTransfer: () => undefined,
      trash: async () => undefined,
      confirm: async () => true,
      sudoPassword: () => (sudo ? 'pw' : undefined),
      sudoFs: evilSudoFs()
    })

    const res = await sftp.download('c1', ['/evil'], target)

    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/unsafe file name/)
    // Nur die harmlose Datei ist angekommen – nichts außerhalb des Zielordners
    expect(await listFiles(dir)).toEqual(['deep/download/evil/ok.txt'])
  })

  it('normale Ordner werden weiterhin vollständig heruntergeladen', async () => {
    const sftp = new SftpService({
      getSftp: async () =>
        ({
          stat: (path: string, cb: (err: Error | null, st?: unknown) => void) => cb(null, path === '/ok' ? dirStats : fileStats(PAYLOAD.length)),
          readdir: (_path: string, cb: (err: Error | null, list?: unknown) => void) =>
            cb(null, ['.', '..', 'a.txt', '.hidden', 'x y.md'].map((filename) => ({ filename, longname: filename, attrs: fileStats(PAYLOAD.length) }))),
          ...payloadFile
        }) as unknown as SFTPWrapper,
      onTransfer: () => undefined,
      trash: async () => undefined,
      confirm: async () => true
    })

    const res = await sftp.download('c1', ['/ok'], target)

    expect(res).toEqual({ ok: true, value: undefined })
    expect(await listFiles(target)).toEqual(['ok/.hidden', 'ok/a.txt', 'ok/x y.md'])
  })
})
