import { describe, expect, it } from 'vitest'
import {
  buildExport,
  exportFileName,
  IMPORT_MAX_DEPTH,
  IMPORT_MAX_NODES,
  parseExport,
  prepareImport,
  serializeExport,
  withImportedCommands
} from '@shared/sessionTransfer'
import { allSessions } from '@shared/tree'
import { isNetworkPath, SessionConfigSchema, type FolderNode, type SessionNode, type TreeNode } from '@shared/types'

function session(id: string, host: string, extra: Record<string, unknown> = {}): SessionNode {
  return {
    id,
    kind: 'session',
    name: host,
    config: SessionConfigSchema.parse({ host, port: 22, username: 'alice', auth: 'password', ...extra })
  }
}

function folder(id: string, name: string, children: TreeNode[]): FolderNode {
  return { id, kind: 'folder', name, children }
}

const tree: TreeNode[] = [
  folder('f1', 'Production', [session('s1', 'web1.example.com'), session('s2', 'db1.example.com')]),
  session('s3', '192.0.2.10')
]

const now = new Date('2026-12-07T10:00:00Z')

describe('session export', () => {
  it('exports the whole tree', () => {
    const file = buildExport(tree, null, {}, now)
    expect(file).toEqual({ format: 'linterm-sessions', version: 1, exportedAt: '2026-12-07T10:00:00.000Z', tree })
  })

  it('exports one folder including the folder itself', () => {
    expect(buildExport(tree, 'f1', {}, now)?.tree).toEqual([tree[0]])
    expect(buildExport(tree, 's3', {}, now)).toBeNull()
    expect(buildExport(tree, 'missing', {}, now)).toBeNull()
  })

  it('removes usernames that equal the default username of the protocol', () => {
    const t2: TreeNode[] = [
      folder('f', 'F', [session('a', '192.0.2.1'), session('b', '192.0.2.2', { username: 'demo' })]),
      session('c', '192.0.2.3', { protocol: 'rdp', port: 3389, username: 'alice' })
    ]
    const file = buildExport(t2, null, { ssh: 'alice', rdp: '' }, now)!
    const users = allSessions(file.tree).map((s) => s.config.username)
    expect(users).toEqual(['', 'demo', 'alice'])
    // The tree itself is not modified
    expect(allSessions(t2)[0]!.config.username).toBe('alice')
  })

  it('removes references to credential profiles, which exist only for the exporting user', () => {
    const t2: TreeNode[] = [session('a', '192.0.2.1', { username: '', credential: 'p1' }), session('b', '192.0.2.2', { username: 'demo' })]
    const file = buildExport(t2, null, { ssh: 'alice' }, now)!
    expect(allSessions(file.tree).map((s) => s.config.credential)).toEqual([undefined, undefined])
    expect(JSON.stringify(file)).not.toContain('p1')
    // Imported sessions do not refer to profiles of another user either
    const r = prepareImport(t2, [], { skipExisting: false })
    expect(allSessions(r.nodes).map((s) => 'credential' in s.config)).toEqual([false, false])
  })

  it('round-trips through the file format', () => {
    const text = serializeExport(buildExport(tree, null, {}, now)!)
    expect(parseExport(text)).toEqual({ ok: true, tree })
  })

  it('suggests safe file names', () => {
    expect(exportFileName(null, now)).toBe('linterm-sessions-2026-12-07.json')
    expect(exportFileName('Prod: EU/West', now)).toBe('Prod_ EU_West.linterm-sessions.json')
    expect(exportFileName('..', now)).toBe('sessions.linterm-sessions.json')
  })
})

describe('session import parsing', () => {
  it('accepts a byte order mark and CRLF line endings', () => {
    const text = '﻿' + serializeExport(buildExport(tree, null, {}, now)!).replace(/\n/g, '\r\n')
    expect(parseExport(text).ok).toBe(true)
  })

  it('refuses files that are not an export', () => {
    expect(parseExport('not json')).toEqual({ ok: false, error: 'invalidJson' })
    expect(parseExport('{"version":1,"tree":[]}')).toEqual({ ok: false, error: 'notAnExport' })
    expect(parseExport('[]')).toEqual({ ok: false, error: 'notAnExport' })
    // A sessions.json from the user data folder is not an export either
    expect(parseExport('{"version":1,"tree":[],"openFolders":[]}')).toEqual({ ok: false, error: 'notAnExport' })
  })

  it('refuses files of a newer format version instead of dropping data', () => {
    expect(parseExport('{"format":"linterm-sessions","version":2,"tree":[]}')).toEqual({ ok: false, error: 'newerVersion' })
  })

  it('refuses invalid sessions', () => {
    const text = JSON.stringify({ format: 'linterm-sessions', version: 1, tree: [{ id: 'x', kind: 'session', name: 'a', config: { host: '' } }] })
    expect(parseExport(text)).toEqual({ ok: false, error: 'invalidContent' })
  })

  it('refuses deeply nested and very large files before validating them', () => {
    let nested: unknown = []
    for (let i = 0; i < IMPORT_MAX_DEPTH + 5; i++) nested = [{ id: `f${i}`, kind: 'folder', name: 'x', children: nested }]
    expect(parseExport(JSON.stringify({ format: 'linterm-sessions', version: 1, tree: nested }))).toEqual({ ok: false, error: 'tooLarge' })

    const many = Array.from({ length: IMPORT_MAX_NODES + 1 }, (_, i) => ({ id: `f${i}`, kind: 'folder', name: 'x', children: [] }))
    expect(parseExport(JSON.stringify({ format: 'linterm-sessions', version: 1, tree: many }))).toEqual({ ok: false, error: 'tooLarge' })
  })
})

describe('prepareImport', () => {
  it('assigns new IDs to every node', () => {
    const r = prepareImport(tree, tree, { skipExisting: false })
    const oldIds = new Set(['f1', 's1', 's2', 's3'])
    const walk = (nodes: TreeNode[]): string[] => nodes.flatMap((n) => [n.id, ...(n.kind === 'folder' ? walk(n.children) : [])])
    const ids = walk(r.nodes)
    expect(ids).toHaveLength(4)
    expect(ids.some((id) => oldIds.has(id))).toBe(false)
    expect(new Set(ids).size).toBe(4)
    expect(r).toMatchObject({ sessions: 3, folders: 1, skipped: 0 })
  })

  it('skips sessions that already exist and folders that become empty', () => {
    const existing = [session('e1', 'WEB1.example.com'), session('e2', 'db1.example.com')]
    const r = prepareImport(tree, existing, { skipExisting: true })
    expect(r).toMatchObject({ sessions: 1, folders: 0, skipped: 2 })
    expect(allSessions(r.nodes).map((s) => s.config.host)).toEqual(['192.0.2.10'])
  })

  it('treats another port, protocol or username as a different session', () => {
    const existing = [session('e1', '192.0.2.10', { port: 2222 }), session('e2', '192.0.2.10', { username: 'demo' })]
    expect(prepareImport(tree, existing, { skipExisting: true }).skipped).toBe(0)
  })

  it('treats an empty username as the default username of the importing user', () => {
    const existing = [session('e1', '192.0.2.10')]
    const imported = [session('a', '192.0.2.10', { username: '' })]
    expect(prepareImport(imported, existing, { skipExisting: true }).skipped).toBe(0)
    expect(prepareImport(imported, existing, { skipExisting: true, defaultUsernames: { ssh: 'alice' } }).skipped).toBe(1)
    expect(prepareImport(imported, existing, { skipExisting: true, defaultUsernames: { rdp: 'alice' } }).skipped).toBe(0)
  })

  it('skips duplicates within the file too', () => {
    const r = prepareImport([session('a', '192.0.2.10'), session('b', '192.0.2.10')], [], { skipExisting: true })
    expect(r).toMatchObject({ sessions: 1, skipped: 1 })
  })

  it('keeps folders that were already empty in the file', () => {
    const r = prepareImport([folder('f', 'Empty', [])], [], { skipExisting: true })
    expect(r).toMatchObject({ folders: 1, sessions: 0 })
  })

  it('cleans names and counts sessions with a start command', () => {
    const r = prepareImport(
      [folder('f', '  ', [{ ...session('a', '192.0.2.20', { startCommand: 'uptime' }), name: 'a\u0007b' }])],
      [],
      { skipExisting: false, folderFallbackName: 'New folder' }
    )
    const f = r.nodes[0] as FolderNode
    expect(f.name).toBe('New folder')
    expect(f.children[0]!.name).toBe('a b')
    expect(r.withStartCommand).toBe(1)
  })
})

describe('imported commands', () => {
  const command = (id: string, line: string, extra: Partial<SessionNode['config']> = {}): SessionNode =>
    session(id, 'localhost', { protocol: 'command', port: 1, username: '', command: line, ...extra })

  it('marks them, so that they are shown before they run for the first time', () => {
    const [c, s] = prepareImport([command('a', 'docker ps'), session('b', '192.0.2.10')], [], { skipExisting: false }).nodes as SessionNode[]
    expect(c!.config.commandImported).toBe(true)
    expect(s!.config).not.toHaveProperty('commandImported')
  })

  it('marks commands that are copied out of a shared file', () => {
    const f = withImportedCommands(folder('f', 'Tools', [command('a', 'docker ps'), session('b', '192.0.2.10')])) as FolderNode
    expect(f.children.map((n) => n.kind === 'session' && n.config.commandImported)).toEqual([true, undefined])
  })

  it('tells commands apart by their text', () => {
    const r = prepareImport([command('a', 'docker ps'), command('b', 'docker images')], [command('c', 'docker ps')], { skipExisting: true })
    expect(r).toMatchObject({ sessions: 1, skipped: 1 })
  })
})

describe('key paths of imported sessions', () => {
  it('recognizes paths on another computer', () => {
    expect(isNetworkPath('\\\\192.0.2.10\\share\\id_ed25519')).toBe(true)
    expect(isNetworkPath('//192.0.2.10/share/id_ed25519')).toBe(true)
    expect(isNetworkPath('\\\\?\\C:\\keys\\id_ed25519')).toBe(true)
    expect(isNetworkPath('C:\\Users\\alice\\.ssh\\id_ed25519')).toBe(false)
    expect(isNetworkPath('~/.ssh/id_ed25519')).toBe(false)
    expect(isNetworkPath('/home/alice/.ssh/id_ed25519')).toBe(false)
  })

  it('drops key paths on another computer and keeps local ones', () => {
    const imported = [
      session('a', '192.0.2.10', { auth: 'key', keyPath: '\\\\192.0.2.20\\share\\id_ed25519' }),
      session('b', '192.0.2.11', { auth: 'key', keyPath: '~/.ssh/id_ed25519' })
    ]
    const [a, b] = prepareImport(imported, [], { skipExisting: false }).nodes as SessionNode[]
    expect(a!.config.keyPath).toBeUndefined()
    expect(a!.config.auth).toBe('key')
    expect(b!.config.keyPath).toBe('~/.ssh/id_ed25519')
  })
})
