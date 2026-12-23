import { describe, expect, it } from 'vitest'
import { addRecent, RECENT_MAX, tabsToRestore, WorkspaceFileSchema, type SavedTab, type SavedTabs } from '@shared/workspace'

const session = (sessionId: string, pinned = false): SavedTab => ({ kind: 'session', sessionId, conn: `c-${sessionId}`, pinned, label: sessionId, protocol: 'ssh' })
const all = (): boolean => true

const saved: SavedTabs = {
  layout: {
    type: 'split',
    id: 's',
    direction: 'horizontal',
    children: [
      { type: 'pane', id: 'g1' },
      { type: 'pane', id: 'g2' }
    ]
  },
  groups: [
    { id: 'g1', tabs: [session('a', true), session('b')], active: 1 },
    { id: 'g2', tabs: [session('c')], active: 0 }
  ],
  activeGroup: 'g2'
}

describe('tabsToRestore', () => {
  it('opens nothing when turned off or nothing was saved', () => {
    expect(tabsToRestore(saved, 'off', all)).toBeNull()
    expect(tabsToRestore(null, 'all', all)).toBeNull()
  })

  it('keeps all tabs with their layout', () => {
    expect(tabsToRestore(saved, 'all', all)).toEqual(saved)
  })

  it('keeps only pinned tabs and removes empty groups', () => {
    expect(tabsToRestore(saved, 'pinned', all)).toEqual({
      layout: { type: 'pane', id: 'g1' },
      groups: [{ id: 'g1', tabs: [session('a', true)], active: 0 }],
      activeGroup: 'g1'
    })
  })

  it('leaves out tabs that are no longer available', () => {
    const r = tabsToRestore(saved, 'all', (t) => t.kind === 'session' && t.sessionId === 'b')
    expect(r?.groups).toEqual([{ id: 'g1', tabs: [session('b')], active: 0 }])
    expect(tabsToRestore(saved, 'all', () => false)).toBeNull()
  })

  it('ignores a layout that does not match the groups', () => {
    const twice: SavedTabs = { ...saved, layout: { type: 'split', id: 's', direction: 'vertical', children: [{ type: 'pane', id: 'g1' }, { type: 'pane', id: 'g1' }] } }
    expect(tabsToRestore(twice, 'all', all)).toBeNull()
    expect(tabsToRestore({ ...saved, layout: { type: 'pane', id: 'other' } }, 'all', all)).toBeNull()
  })
})

describe('workspace file', () => {
  it('drops damaged tabs but keeps the recently used sessions', () => {
    expect(WorkspaceFileSchema.parse({ version: 1, tabs: { layout: 1 }, recent: ['a'] })).toEqual({ version: 1, tabs: null, recent: ['a'] })
  })

  it('never stores unknown fields such as a password', () => {
    const tab = { ...session('a'), override: { username: 'root', password: 'secret' } }
    const file = WorkspaceFileSchema.parse({ version: 1, tabs: { ...saved, layout: { type: 'pane', id: 'g1' }, groups: [{ id: 'g1', tabs: [tab], active: 0 }] }, recent: [] })
    expect(file.tabs?.groups[0]?.tabs[0]).toMatchObject({ override: { username: 'root' } })
    expect(JSON.stringify(file)).not.toContain('secret')
  })

  it('puts the last used session first and limits the list', () => {
    expect(addRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    const many = Array.from({ length: 100 }, (_, i) => String(i)).reduce<string[]>((r, id) => addRecent(r, id), [])
    expect(many[0]).toBe('99')
    expect(many.length).toBe(RECENT_MAX * 4)
  })
})
