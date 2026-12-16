import { mkdtempSync, promises as fs, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backupPath, canWrite, serializeShared, SharedSessions } from '../../src/main/store/SharedSessions'
import {
  applySharedOp,
  copyOps,
  isUntrustedShared,
  parseSharedId,
  prefixTree,
  sharedNodeId,
  sharedRootId,
  unprefixTree,
  type SharedSourceView
} from '@shared/sharedSessions'
import { allSessions, findNode } from '@shared/tree'
import { SessionConfigSchema, SettingsSchema, type FolderNode, type SessionNode, type TreeNode } from '@shared/types'

function session(id: string, host: string, name = host): SessionNode {
  return { id, kind: 'session', name, config: SessionConfigSchema.parse({ host, port: 22, username: '', auth: 'password' }) }
}

const tree: TreeNode[] = [
  { id: 'f1', kind: 'folder', name: 'Production', children: [session('s1', '192.0.2.10', 'web-01'), session('s2', '192.0.2.11', 'db-01')] },
  session('s3', '192.0.2.12', 'backup')
]

describe('shared IDs', () => {
  it('prefixes and parses IDs', () => {
    expect(parseSharedId(sharedRootId('src-1'))).toEqual({ sourceId: 'src-1', node: null })
    expect(parseSharedId(sharedNodeId('src-1', 'abc'))).toEqual({ sourceId: 'src-1', node: 'abc' })
    expect(parseSharedId('abc')).toBeNull()
    expect(parseSharedId('shared:')).toBeNull()
    const prefixed = prefixTree('src-1', tree)
    expect(findNode(prefixed, 'shared:src-1:s2')?.name).toBe('db-01')
    expect(unprefixTree('src-1', prefixed)).toEqual(tree)
  })
})

describe('settings', () => {
  it('keeps valid shared sources and drops invalid ones', () => {
    expect(SettingsSchema.parse({}).sharedSources).toEqual([])
    const s = SettingsSchema.parse({ sharedSources: [{ id: 'a1', path: '/mnt/share/sessions.json' }, { id: '../x', path: '' }, 'nonsense'] })
    expect(s.sharedSources).toEqual([{ id: 'a1', path: '/mnt/share/sessions.json', name: '' }])
    expect(SettingsSchema.parse({ sharedSources: 'x' }).sharedSources).toEqual([])
  })

  it('keeps the trust setting of a shared source and treats an invalid one as not trusted', () => {
    const s = SettingsSchema.parse({ sharedSources: [{ id: 'a1', path: '/a', trusted: true }, { id: 'a2', path: '/b', trusted: 'yes' }, { id: 'a3', path: '/c' }] })
    expect(s.sharedSources.map((x) => x.trusted === true)).toEqual([true, false, false])
  })
})

describe('isUntrustedShared', () => {
  const sources = SettingsSchema.parse({ sharedSources: [{ id: 'trusted', path: '/a', trusted: true }, { id: 'other', path: '/b' }] }).sharedSources

  it('treats own sessions and sessions of trusted files alike', () => {
    expect(isUntrustedShared('s1', sources)).toBe(false)
    expect(isUntrustedShared(sharedNodeId('trusted', 's1'), sources)).toBe(false)
  })

  it('does not trust files by default, unknown files or malformed shared IDs', () => {
    expect(isUntrustedShared(sharedNodeId('other', 's1'), sources)).toBe(true)
    expect(isUntrustedShared(sharedNodeId('removed', 's1'), sources)).toBe(true)
    expect(isUntrustedShared('shared:', sources)).toBe(true)
  })
})

describe('applySharedOp', () => {
  it('adds sessions and folders', () => {
    const r = applySharedOp(tree, { op: 'add', parentId: 'f1', node: session('n1', '192.0.2.20') })
    expect(r.ok && (findNode(r.tree, 'f1') as FolderNode).children.map((c) => c.id)).toEqual(['s1', 's2', 'n1'])
    expect(applySharedOp(tree, { op: 'add', parentId: 'missing', node: session('n1', '192.0.2.20') })).toEqual({ ok: false, conflict: true })
    expect(applySharedOp(tree, { op: 'add', parentId: null, node: session('s1', '192.0.2.20') })).toEqual({ ok: false, conflict: true })
  })

  it('updates a session only if nobody changed it in the meantime', () => {
    const base = { name: 'web-01', config: (findNode(tree, 's1') as SessionNode).config }
    const config = { ...base.config, port: 2222 }
    const r = applySharedOp(tree, { op: 'update', id: 's1', name: 'web-01', config, base })
    expect(r.ok && (findNode(r.tree, 's1') as SessionNode).config.port).toBe(2222)
    const changed = r.ok ? r.tree : []
    expect(applySharedOp(changed, { op: 'update', id: 's1', name: 'web', config, base })).toEqual({ ok: false, conflict: true })
  })

  it('never writes a reference to a personal credential profile into the file', () => {
    // e.g. a personal session that uses a credential profile, copied into the shared file
    const own = { ...session('n1', '192.0.2.20'), config: { ...session('n1', '192.0.2.20').config, credential: 'default-ssh' } }
    const added = applySharedOp(tree, { op: 'add', parentId: null, node: own })
    expect(added.ok && (findNode(added.tree, 'n1') as SessionNode).config).not.toHaveProperty('credential')
    const base = { name: 'web-01', config: (findNode(tree, 's1') as SessionNode).config }
    const updated = applySharedOp(tree, { op: 'update', id: 's1', name: 'web-01', config: { ...base.config, credential: 'default-ssh' }, base })
    expect(updated.ok && (findNode(updated.tree, 's1') as SessionNode).config).not.toHaveProperty('credential')
  })

  it('renames only from the name the user saw', () => {
    expect(applySharedOp(tree, { op: 'rename', id: 'f1', name: 'Prod', baseName: 'Production' }).ok).toBe(true)
    expect(applySharedOp(tree, { op: 'rename', id: 'f1', name: 'Prod', baseName: 'Old' })).toEqual({ ok: false, conflict: true })
  })

  it('treats removing an already removed node as done', () => {
    const r = applySharedOp(tree, { op: 'remove', ids: ['s3', 'gone'] })
    expect(r.ok && allSessions(r.tree).map((s) => s.id)).toEqual(['s1', 's2'])
  })

  it('moves only existing nodes into existing folders, never into themselves', () => {
    const r = applySharedOp(tree, { op: 'move', ids: ['s3'], parentId: 'f1', index: 0 })
    expect(r.ok && (findNode(r.tree, 'f1') as FolderNode).children[0]!.id).toBe('s3')
    expect(applySharedOp(tree, { op: 'move', ids: ['gone'], parentId: 'f1', index: 0 })).toEqual({ ok: false, conflict: true })
    expect(applySharedOp(tree, { op: 'move', ids: ['f1'], parentId: 'f1', index: 0 })).toEqual({ ok: false, conflict: true })
  })

  it('copies folders with their content as a sequence of add operations', () => {
    let n = 0
    const ops = copyOps(tree[0]!, null, () => `c${++n}`)
    let result: TreeNode[] = []
    for (const op of ops) {
      const r = applySharedOp(result, op)
      expect(r.ok).toBe(true)
      if (r.ok) result = r.tree
    }
    const [s1, s2] = (tree[0] as FolderNode).children
    expect(result).toEqual([{ id: 'c1', kind: 'folder', name: 'Production', children: [{ ...s1!, id: 'c2' }, { ...s2!, id: 'c3' }] }])
  })
})

describe('SharedSessions', () => {
  let dir: string
  let file: string
  let service: SharedSessions
  let views: SharedSourceView[] = []

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-shared-'))
    file = join(dir, 'team.linterm-sessions.json')
    await fs.writeFile(file, serializeShared(tree))
    service = new SharedSessions(join(dir, 'cache'), (v) => (views = v), 0)
    await service.setSources([{ id: 'team', path: file, name: '' }])
  })
  afterEach(() => {
    service.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  const read = async (): Promise<TreeNode[]> => JSON.parse(await fs.readFile(file, 'utf8')).tree

  it('loads the file with prefixed IDs and a name from the file name', () => {
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({ id: 'team', name: 'team', status: 'ok', writable: true })
    expect(allSessions(views[0]!.tree).map((s) => s.id)).toEqual(['shared:team:s1', 'shared:team:s2', 'shared:team:s3'])
  })

  it('applies changes to the current content, so changes of others are kept', async () => {
    // Someone else adds a session after this instance has read the file
    const theirs = applySharedOp(tree, { op: 'add', parentId: null, node: session('x1', '198.51.100.1') })
    await fs.writeFile(file, serializeShared(theirs.ok ? theirs.tree : []))

    expect(await service.apply('team', { op: 'rename', id: 's1', name: 'web-01a', baseName: 'web-01' })).toEqual({ ok: true })
    const saved = await read()
    expect(findNode(saved, 'x1')).toBeDefined()
    expect(findNode(saved, 's1')?.name).toBe('web-01a')
    expect(findNode(views[0]!.tree, 'shared:team:x1')).toBeDefined()
  })

  it('refuses a change to a node that someone else changed and loads the current state', async () => {
    const theirs = applySharedOp(tree, { op: 'rename', id: 's1', name: 'renamed', baseName: 'web-01' })
    await fs.writeFile(file, serializeShared(theirs.ok ? theirs.tree : []))
    const r = await service.apply('team', { op: 'rename', id: 's1', name: 'mine', baseName: 'web-01' })
    expect(r).toMatchObject({ ok: false, conflict: true })
    expect(findNode(await read(), 's1')?.name).toBe('renamed')
    expect(findNode(views[0]!.tree, 'shared:team:s1')?.name).toBe('renamed')
  })

  it('writes in place and keeps owner, permissions and inode of the file', async () => {
    await fs.chmod(file, 0o664)
    const before = statSync(file)
    await service.apply('team', { op: 'remove', ids: ['s3'] })
    const after = statSync(file)
    expect(after.ino).toBe(before.ino)
    expect(after.mode).toBe(before.mode)
    expect(after.uid).toBe(before.uid)
    expect(allSessions(await read()).map((s) => s.id)).toEqual(['s1', 's2'])
  })

  it('keeps the previous version next to the file before writing', async () => {
    const before = await fs.readFile(file, 'utf8')
    await service.apply('team', { op: 'remove', ids: ['s3'] })
    expect(await fs.readFile(backupPath(file), 'utf8')).toBe(before)
  })

  it('shows the copy next to the file when the file is broken and nothing else is known', async () => {
    await fs.writeFile(backupPath(file), serializeShared(tree))
    await fs.writeFile(file, '{"format":"linterm-sessions","version":1,"tree":[')
    service.stop()
    service = new SharedSessions(join(dir, 'cache2'), (v) => (views = v), 0)
    await service.setSources([{ id: 'other', path: file, name: '' }])
    expect(views[0]).toMatchObject({ status: 'invalid', writable: false })
    expect(allSessions(views[0]!.tree)).toHaveLength(3)
  })

  it('shows the last copy when the file is not reachable', async () => {
    await fs.rm(file)
    await service.refresh()
    expect(views[0]).toMatchObject({ status: 'offline', writable: false })
    expect(allSessions(views[0]!.tree)).toHaveLength(3)

    // Also after a restart, from the offline copy
    service.stop()
    service = new SharedSessions(join(dir, 'cache'), (v) => (views = v), 0)
    await service.setSources([{ id: 'team', path: file, name: 'Team' }])
    expect(views[0]).toMatchObject({ name: 'Team', status: 'offline', writable: false })
    expect(allSessions(views[0]!.tree)).toHaveLength(3)
    expect(await service.apply('team', { op: 'remove', ids: ['s1'] })).toMatchObject({ ok: false })
  })

  it('keeps the last state when the file is invalid, e.g. while someone writes it', async () => {
    await fs.writeFile(file, '{"format":"linterm-sessions","version":1,"tree":[')
    await service.refresh()
    expect(views[0]).toMatchObject({ status: 'invalid', writable: false })
    expect(allSessions(views[0]!.tree)).toHaveLength(3)
    expect(await service.apply('team', { op: 'remove', ids: ['s1'] })).toMatchObject({ ok: false })
  })

  it.skipIf(process.getuid?.() === 0)('offers no editing without write permission', async () => {
    await fs.chmod(file, 0o444)
    expect(await canWrite(file)).toBe(false)
    await service.setSources([{ id: 'team2', path: file, name: '' }])
    expect(views[0]).toMatchObject({ writable: false, status: 'ok' })
    expect(await service.apply('team2', { op: 'remove', ids: ['s1'] })).toMatchObject({ ok: false })
    expect(allSessions(await read())).toHaveLength(3)
  })

  it('creates a new file but never overwrites an existing one', async () => {
    const created = join(dir, 'new.json')
    await SharedSessions.create(created)
    expect(JSON.parse(await fs.readFile(created, 'utf8'))).toMatchObject({ format: 'linterm-sessions', version: 1, tree: [] })
    await expect(SharedSessions.create(file)).rejects.toThrow()
    expect(allSessions(await read())).toHaveLength(3)
  })
})
