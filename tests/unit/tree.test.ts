import { describe, expect, it } from 'vitest'
import {
  allIds,
  duplicateNode,
  ensureUniqueIds,
  findNode,
  findParentId,
  folderPath,
  insertNode,
  isDescendant,
  moveNodes,
  removeNodes,
  sortTree,
  updateNode
} from '@shared/tree'
import type { SessionConfig, TreeNode } from '@shared/types'

const cfg: SessionConfig = { protocol: 'ssh', host: 'h', port: 22, username: 'u', auth: 'password', color: 'gray', keepaliveSec: 30, rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
const s = (id: string): TreeNode => ({ id, kind: 'session', name: id, config: { ...cfg } })
const f = (id: string, children: TreeNode[] = []): TreeNode => ({ id, kind: 'folder', name: id, children })

const sample = (): TreeNode[] => [f('A', [s('a1'), s('a2'), f('B', [s('b1')])]), s('r1'), s('r2')]
const shape = (t: readonly TreeNode[]): unknown =>
  t.map((n) => (n.kind === 'folder' ? { [n.id]: shape(n.children) } : n.id))

describe('tree', () => {
  it('findet Knoten und Eltern', () => {
    const t = sample()
    expect(findNode(t, 'b1')?.id).toBe('b1')
    expect(findNode(t, 'nope')).toBeUndefined()
    expect(findParentId(t, 'b1')).toBe('B')
    expect(findParentId(t, 'r1')).toBeNull()
    expect(findParentId(t, 'nope')).toBeUndefined()
    expect(isDescendant(t, 'A', 'b1')).toBe(true)
    expect(isDescendant(t, 'B', 'a1')).toBe(false)
    expect(folderPath(t, 'b1')).toEqual(['A', 'B'])
  })

  it('fügt ein und entfernt, ohne das Original zu verändern', () => {
    const t = sample()
    const before = JSON.stringify(t)
    const t2 = insertNode(t, 'B', 0, s('new'))
    expect(shape(t2)).toEqual([{ A: ['a1', 'a2', { B: ['new', 'b1'] }] }, 'r1', 'r2'])
    const t3 = removeNodes(t2, new Set(['A']))
    expect(shape(t3)).toEqual(['r1', 'r2'])
    expect(JSON.stringify(t)).toBe(before)
  })

  it('fügt bei unbekanntem Ordner in die Wurzel ein', () => {
    expect(shape(insertNode(sample(), 'gibtsnicht', 0, s('x')))).toEqual([
      { A: ['a1', 'a2', { B: ['b1'] }] },
      'r1',
      'r2',
      'x'
    ])
  })

  it('verschiebt innerhalb desselben Ordners nach unten (Index-Korrektur)', () => {
    // r1 hinter r2: Index 3 in der Wurzel (vor dem Entfernen)
    expect(shape(moveNodes(sample(), ['r1'], null, 3))).toEqual([{ A: ['a1', 'a2', { B: ['b1'] }] }, 'r2', 'r1'])
  })

  it('verschiebt nach oben', () => {
    expect(shape(moveNodes(sample(), ['r2'], null, 0))).toEqual(['r2', { A: ['a1', 'a2', { B: ['b1'] }] }, 'r1'])
  })

  it('verschiebt in einen Ordner', () => {
    expect(shape(moveNodes(sample(), ['r1', 'r2'], 'B', 1))).toEqual([{ A: ['a1', 'a2', { B: ['b1', 'r1', 'r2'] }] }])
  })

  it('verhindert, dass ein Ordner in sich selbst verschoben wird', () => {
    const t = sample()
    expect(shape(moveNodes(t, ['A'], 'B', 0))).toEqual(shape(t))
    expect(shape(moveNodes(t, ['A'], 'A', 0))).toEqual(shape(t))
  })

  it('verschiebt nur oberste Knoten, wenn Ordner und Kind gewählt sind', () => {
    const out = moveNodes(sample(), ['A', 'a1'], null, 3)
    expect(shape(out)).toEqual(['r1', 'r2', { A: ['a1', 'a2', { B: ['b1'] }] }])
    expect(allIds(out).length).toBe(allIds(sample()).length)
  })

  it('dupliziert mit neuen IDs direkt hinter dem Original', () => {
    const [t, newId] = duplicateNode(sample(), 'A')
    expect(newId).toBeTruthy()
    expect(t.length).toBe(4)
    expect(t[1]!.name).toBe('A (Kopie)')
    const ids = allIds(t)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('aktualisiert Knoten', () => {
    const t = updateNode(sample(), 'b1', (n) => ({ ...n, name: 'neu' }))
    expect(findNode(t, 'b1')?.name).toBe('neu')
  })

  it('repariert doppelte IDs', () => {
    const t = ensureUniqueIds([s('x'), f('F', [s('x')])])
    const ids = allIds(t)
    expect(new Set(ids).size).toBe(3)
  })
})

describe('sortTree', () => {
  const named = (id: string, name: string, children?: TreeNode[]): TreeNode =>
    children ? { id, kind: 'folder', name, children } : { id, kind: 'session', name, config: { ...cfg } }
  const tree = (): TreeNode[] => [
    named('f2', 'zeta', [named('x', 'web-10'), named('y', 'Web-2'), named('z', 'db', [])]),
    named('s1', 'beta'),
    named('f1', 'Alpha', []),
    named('s2', 'Gamma'),
    named('s3', 'alpha')
  ]
  const names = (t: readonly TreeNode[]): unknown => t.map((n) => (n.kind === 'folder' ? { [n.name]: names(n.children) } : n.name))

  it('sorts by name with sessions before folders on every level', () => {
    expect(names(sortTree(tree(), 'name-sessions-first', 'en'))).toEqual([
      'alpha',
      'beta',
      'Gamma',
      { Alpha: [] },
      { zeta: ['Web-2', 'web-10', { db: [] }] }
    ])
  })

  it('can put folders first', () => {
    expect(names(sortTree(tree(), 'name-folders-first', 'en'))).toEqual([
      { Alpha: [] },
      { zeta: [{ db: [] }, 'Web-2', 'web-10'] },
      'alpha',
      'beta',
      'Gamma'
    ])
  })

  it('keeps the manual order and never changes the input', () => {
    const input = tree()
    const before = JSON.stringify(input)
    expect(sortTree(input, 'manual').map((n) => n.id)).toEqual(['f2', 's1', 'f1', 's2', 's3'])
    sortTree(input, 'name-sessions-first')
    expect(JSON.stringify(input)).toBe(before)
  })

  it('keeps the saved order for equal names', () => {
    const t = [named('b', 'Same'), named('a', 'same')]
    expect(sortTree(t, 'name-sessions-first', 'en').map((n) => n.id)).toEqual(['b', 'a'])
  })
})
