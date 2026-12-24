import { randomBytes } from 'node:crypto'
import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, type SFTPWrapper } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TransferEvent } from '@shared/types'
import { SftpService } from '../../src/main/sftp/SftpService'
import { startTestServer, type TestServer } from '../support/testServer'

/** The transfer list against the test server: queue, pausing, conflicts, permissions, comparing folders */

let dir: string
let remoteRoot: string
let local: string
let server: TestServer
let clients: Client[]
let sftpNow: SFTPWrapper
let events: TransferEvent[]
let trashed: string[]
let onEvent: (e: TransferEvent) => void
let service: SftpService

async function connect(): Promise<void> {
  const client = new Client()
  clients.push(client)
  client.on('error', () => undefined)
  await new Promise<void>((resolve, reject) => {
    client.once('ready', resolve)
    client.once('error', reject)
    client.connect({ host: '127.0.0.1', port: server.port, username: 'demo', password: 'secret' })
  })
  sftpNow = await new Promise((resolve, reject) => client.sftp((err, s) => (err ? reject(err) : resolve(s))))
}

beforeEach(async () => {
  dir = await fs.realpath(mkdtempSync(join(tmpdir(), 'linterm-transfers-')))
  remoteRoot = join(dir, 'remote')
  local = join(dir, 'local')
  await fs.mkdir(remoteRoot)
  await fs.mkdir(local)
  server = await startTestServer({ root: remoteRoot, username: 'demo', password: 'secret' })
  clients = []
  events = []
  trashed = []
  onEvent = () => undefined
  await connect()
  service = new SftpService({
    getSftp: async () => sftpNow,
    onTransfer: (e) => {
      events.push(e)
      onEvent(e)
    },
    confirm: async () => false,
    trash: async (path) => {
      trashed.push(path)
      await fs.unlink(path)
    }
  })
})
afterEach(async () => {
  for (const c of clients) c.end()
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

const write = async (path: string, content: string | Buffer, mtime?: number): Promise<void> => {
  await fs.mkdir(join(path, '..'), { recursive: true })
  await fs.writeFile(path, content)
  if (mtime !== undefined) await fs.utimes(path, mtime / 1000, mtime / 1000)
}
const text = (path: string): Promise<string> => fs.readFile(path, 'utf8')
const last = (): TransferEvent => events.at(-1)!
const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('Timed out')
}

describe('queue', () => {
  it('runs three transfers at a time', async () => {
    const names = Array.from({ length: 8 }, (_, i) => `f${i}`)
    for (const n of names) await write(join(local, n), randomBytes(200_000))
    const state = new Map<string, string>()
    let most = 0
    onEvent = (e) => {
      state.set(e.id, e.status)
      most = Math.max(most, [...state.values()].filter((s) => s === 'running').length)
    }
    expect(await service.upload('c1', names.map((n) => join(local, n)), '/')).toEqual({ ok: true, value: undefined })
    expect(most).toBe(3)
    expect([...state.values()]).toEqual(names.map(() => 'done'))
    expect((await fs.readdir(remoteRoot)).sort()).toEqual(names)
  })

  it('counts the files of a folder', async () => {
    await write(join(local, 'd/a'), 'aaa')
    await write(join(local, 'd/sub/b'), 'bb')
    await service.upload('c1', [join(local, 'd')], '/')
    expect(last()).toMatchObject({ status: 'done', name: 'd', targetDir: '/', bytes: 5, total: 5, filesDone: 2, filesTotal: 2 })
  })
})

describe('the end of a transfer', () => {
  it('is reported once with the path on the server', async () => {
    const ended: string[] = []
    const own = new SftpService({
      getSftp: async () => sftpNow,
      onTransfer: () => undefined,
      onTransferEnd: (e, remote) => ended.push(`${e.direction} ${remote} ${e.status} ${e.filesDone}`),
      confirm: async () => true,
      trash: async () => undefined
    })
    await write(join(local, 'a'), 'aaa')
    await write(join(remoteRoot, 'sub/b'), 'bb')
    await own.upload('c1', [join(local, 'a')], '/sub')
    await own.download('c1', ['/sub/b', '/sub/missing'], local)
    await own.fetchFile('c1', '/sub/b', join(local, 'edit'))
    expect(ended.sort()).toEqual(['download /sub/b done 1', 'download /sub/b done 1', 'download /sub/missing error 0', 'upload /sub/a done 1'])
  })
})

describe('pausing', () => {
  const big = randomBytes(6 * 1024 * 1024)

  const pauseAtHalf = (): void => {
    onEvent = (e) => {
      if (e.status !== 'running' || e.bytes === 0) return
      onEvent = () => undefined
      // Blocks arrive out of order: wait until the start of the file is complete, there is nothing to continue before that
      setTimeout(() => service.pause(e.id), 5)
    }
  }

  it.each(['upload', 'download'] as const)('continues an interrupted %s where it stopped', async (direction) => {
    const [from, toDir] = direction === 'upload' ? [local, remoteRoot] : [remoteRoot, local]
    await write(join(from, 'big'), big)
    pauseAtHalf()
    await (direction === 'upload' ? service.upload('c1', [join(local, 'big')], '/') : service.download('c1', ['/big'], local))
    expect(last().status).toBe('paused')
    // Nothing incomplete has the name of the file
    const parts = await fs.readdir(toDir)
    expect(parts).toEqual([expect.stringMatching(/^\.linterm-.*\.part$/)])

    onEvent = () => undefined
    const before = events.length
    service.resume(last().id)
    await until(() => last().status === 'done')
    const first = events.slice(before).find((e) => e.bytes > 0)!
    expect(first.bytes).toBeGreaterThan(0)
    expect(last().bytes).toBe(big.length)
    expect(await fs.readdir(toDir)).toEqual(['big'])
    expect((await fs.readFile(join(toDir, 'big'))).equals(big)).toBe(true)
  })

  it('keeps track of the unfinished file when the connection is lost while continuing', async () => {
    await write(join(local, 'big'), big)
    pauseAtHalf()
    await service.upload('c1', [join(local, 'big')], '/')
    const id = last().id
    const working = sftpNow
    sftpNow = new Proxy(working, {
      get: (target, key) => {
        if (key === 'stat') return (path: string, cb: Parameters<SFTPWrapper['stat']>[1]) => (path.endsWith('.part') ? cb(new Error('No response from server'), undefined as never) : target.stat(path, cb))
        const value: unknown = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
    service.resume(id)
    await until(() => last().status === 'error' || last().status === 'done')
    sftpNow = working
    if (last().status === 'error') service.resume(id)
    await until(() => last().status === 'done')
    expect(await fs.readdir(remoteRoot)).toEqual(['big'])
  })

  it('starts again when the source has changed', async () => {
    await write(join(local, 'big'), big)
    pauseAtHalf()
    await service.upload('c1', [join(local, 'big')], '/')
    onEvent = () => undefined
    const other = randomBytes(3 * 1024 * 1024)
    await write(join(local, 'big'), other)
    service.resume(last().id)
    await until(() => last().status === 'done')
    expect(await fs.readdir(remoteRoot)).toEqual(['big'])
    expect((await fs.readFile(join(remoteRoot, 'big'))).equals(other)).toBe(true)
  })

  it('does not copy finished files of a folder again', async () => {
    await write(join(local, 'd/a'), 'aaa')
    await write(join(local, 'd/b'), big)
    const upload = service.upload('c1', [join(local, 'd')], '/')
    // Pause as soon as the first file is finished and the second one has been started
    let names: string[] = []
    while (!names.includes('a') || names.length < 2) names = await fs.readdir(join(remoteRoot, 'd')).catch(() => [])
    service.pause(last().id)
    await upload
    expect(last()).toMatchObject({ status: 'paused', filesDone: 1, filesTotal: 2 })
    onEvent = () => undefined
    await write(join(remoteRoot, 'd/a'), 'kept')
    service.resume(last().id)
    await until(() => last().status === 'done')
    expect(await text(join(remoteRoot, 'd/a'))).toBe('kept')
    expect(last()).toMatchObject({ bytes: big.length + 3, filesDone: 2 })
  })

  it.each(['cancel', 'forget'] as const)('removes the unfinished file (%s)', async (how) => {
    await write(join(local, 'big'), big)
    pauseAtHalf()
    await service.upload('c1', [join(local, 'big')], '/')
    expect(await fs.readdir(remoteRoot)).toHaveLength(1)
    if (how === 'cancel') service.cancel(last().id)
    else service.forget([last().id])
    let left = 1
    void (async () => {
      while (left > 0) left = (await fs.readdir(remoteRoot)).length
    })()
    await until(() => left === 0)
  })

  it('continues after a lost connection', async () => {
    await write(join(remoteRoot, 'big'), big)
    onEvent = (e) => {
      if (e.status !== 'running' || e.bytes === 0) return
      onEvent = () => undefined
      server.dropAll()
      service.connectionLost('c1')
    }
    const res = await service.download('c1', ['/big'], local)
    expect(res).toEqual({ ok: false, error: 'big: The connection was closed.' })
    await connect()
    service.resume(last().id)
    await until(() => last().status === 'done')
    expect((await fs.readFile(join(local, 'big'))).equals(big)).toBe(true)
    expect(await fs.readdir(local)).toEqual(['big'])
  })

  it('cleans up when the connection is closed', async () => {
    await write(join(local, 'big'), big)
    let closed: Promise<void> | null = null
    onEvent = (e) => {
      if (e.status === 'running' && e.bytes > 0) closed ??= service.closeConnection('c1')
    }
    await service.upload('c1', [join(local, 'big')], '/')
    await closed
    expect(await fs.readdir(remoteRoot)).toEqual([])
    expect(service.hasTransfers('c1')).toBe(false)
  })
})

describe('conflicts', () => {
  beforeEach(async () => {
    for (const n of ['a.txt', 'b.txt', 'c.txt', 'new.txt']) await write(join(local, n), `local ${n}`)
    for (const n of ['a.txt', 'b.txt', 'c.txt', 'c (2).txt']) await write(join(remoteRoot, n), 'remote')
  })
  const paths = (): string[] => ['a.txt', 'b.txt', 'c.txt', 'new.txt'].map((n) => join(local, n))

  it('lists items that exist on both sides', async () => {
    const r = await service.conflicts('c1', 'upload', paths(), '/')
    expect(r.ok && r.value.map((c) => c.name)).toEqual(['a.txt', 'b.txt', 'c.txt'])
    expect(r.ok && r.value[0]).toMatchObject({ source: { size: 11, isDir: false }, target: { size: 6 } })
  })

  it('follows the decision for every item', async () => {
    await service.upload('c1', paths(), '/', { decisions: { 'a.txt': 'overwrite', 'b.txt': 'skip', 'c.txt': 'rename' } })
    expect(await text(join(remoteRoot, 'a.txt'))).toBe('local a.txt')
    expect(await text(join(remoteRoot, 'b.txt'))).toBe('remote')
    expect(await text(join(remoteRoot, 'c.txt'))).toBe('remote')
    expect(await text(join(remoteRoot, 'c (3).txt'))).toBe('local c.txt')
    expect(await text(join(remoteRoot, 'new.txt'))).toBe('local new.txt')
  })

  it('never overwrites without a decision', async () => {
    expect(await service.upload('c1', paths(), '/')).toEqual({ ok: true, value: undefined })
    expect(events).toEqual([])
    expect(await text(join(remoteRoot, 'a.txt'))).toBe('remote')
  })
})

describe.skipIf(process.platform === 'win32')('permissions', () => {
  it('applies them to a folder and its contents', async () => {
    await write(join(remoteRoot, 'd/sub/f'), 'x')
    await write(join(dir, 'outside'), 'x')
    await fs.chmod(join(dir, 'outside'), 0o600)
    await fs.symlink(join(dir, 'outside'), join(remoteRoot, 'd/link'))
    expect(await service.chmod('c1', ['/d'], 0o640, true)).toEqual({ ok: true, value: undefined })
    const mode = async (p: string): Promise<number> => (await fs.stat(p)).mode & 0o7777
    expect(await mode(join(remoteRoot, 'd'))).toBe(0o750)
    expect(await mode(join(remoteRoot, 'd/sub'))).toBe(0o750)
    expect(await mode(join(remoteRoot, 'd/sub/f'))).toBe(0o640)
    // Links are not followed
    expect(await mode(join(dir, 'outside'))).toBe(0o600)
  })
})

describe('comparing and synchronizing', () => {
  const T = 1_700_000_000_000

  it('makes both sides equal, also in a second comparison', async () => {
    await write(join(local, 'same'), 'x', T)
    await write(join(remoteRoot, 'same'), 'x', T)
    await write(join(local, 'sub/new'), 'new', T)
    await write(join(remoteRoot, 'gone'), 'old', T)
    const r = await service.compare('c1', local, '/')
    expect(r.ok && r.value).toMatchObject({ equal: 1, skipped: 0, diffs: [{ path: 'gone', local: null }, { path: 'sub/new', remote: null }] })
    const done = await service.sync('c1', local, '/', [
      { path: 'sub/new', action: 'upload' },
      { path: 'gone', action: 'deleteRemote' }
    ])
    expect(done).toEqual({ ok: true, value: undefined })
    expect(await text(join(remoteRoot, 'sub/new'))).toBe('new')
    const again = await service.compare('c1', local, '/')
    expect(again.ok && again.value).toEqual({ diffs: [], equal: 2, skipped: 0 })
  })

  it('downloads, and moves local files to the trash', async () => {
    await write(join(remoteRoot, 'a/b'), 'b', T)
    await write(join(local, 'extra'), 'x')
    const done = await service.sync('c1', local, '/', [
      { path: 'a/b', action: 'download' },
      { path: 'extra', action: 'deleteLocal' }
    ])
    expect(done.ok).toBe(true)
    expect(await text(join(local, 'a/b'))).toBe('b')
    expect(trashed).toEqual([join(local, 'extra')])
  })

  it('deletes nothing after a failed copy', async () => {
    await write(join(remoteRoot, 'keep'), 'x')
    const done = await service.sync('c1', local, '/', [
      { path: 'missing', action: 'upload' },
      { path: 'keep', action: 'deleteRemote' }
    ])
    expect(done.ok).toBe(false)
    expect(await fs.readdir(remoteRoot)).toEqual(['keep'])
  })

  it('rejects local paths outside of the folder', async () => {
    for (const path of ['../x', 'a/../../x', '/etc/x']) {
      const done = await service.sync('c1', local, '/', [{ path, action: 'download' }])
      expect(done.ok).toBe(false)
    }
    expect(events).toEqual([])
  })
})
