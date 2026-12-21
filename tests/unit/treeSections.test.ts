import { describe, expect, it } from 'vitest'
import {
  isSectionHeaderId,
  isSectionId,
  isSharedRootId,
  SECTION_PRIVATE,
  sectionCollapsedKey,
  storedParentId,
  withoutSections,
  withSections
} from '@shared/treeSections'
import type { TreeNode } from '@shared/types'

const folder = (id: string, children: TreeNode[] = []): TreeNode => ({ id, kind: 'folder', name: id, children })
const labels = { private: 'Private' }

describe('session list sections', () => {
  it('shows no sections without shared files', () => {
    const personal = [folder('a'), folder('b')]
    expect(withSections(personal, [], labels)).toBe(personal)
  })

  it('shows "Private" followed by one section per shared file', () => {
    const personal = [folder('a')]
    const shared = [folder('shared:team'), folder('shared:ops')]
    const tree = withSections(personal, shared, labels)
    expect(tree.map((n) => [n.id, n.name])).toEqual([
      [SECTION_PRIVATE, 'Private'],
      ['shared:team', 'shared:team'],
      ['shared:ops', 'shared:ops']
    ])
    expect(tree[0]!.kind === 'folder' && tree[0]!.children).toEqual(personal)
    expect(tree.slice(1)).toEqual(shared)
  })

  it('removes the section level again', () => {
    const personal = [folder('a'), folder('b')]
    const shared = [folder('shared:team')]
    expect(withoutSections(withSections(personal, shared, labels)).map((n) => n.id)).toEqual(['a', 'b', 'shared:team'])
    expect(withoutSections(personal)).toEqual(personal)
  })

  it('maps the "Private" section to the top level of the stored tree', () => {
    expect(storedParentId(SECTION_PRIVATE)).toBeNull()
    expect(storedParentId(null)).toBeNull()
    expect(storedParentId('folder-1')).toBe('folder-1')
  })

  it('recognizes section headers and keeps the collapsed marker apart from folder IDs', () => {
    expect(isSectionId(SECTION_PRIVATE)).toBe(true)
    expect(isSectionId('shared:team')).toBe(false)
    expect(isSectionId(null)).toBe(false)
    expect(isSharedRootId('shared:team')).toBe(true)
    expect(isSharedRootId('shared:team:folder-1')).toBe(false)
    expect(isSharedRootId('folder-1')).toBe(false)
    expect(isSectionHeaderId(SECTION_PRIVATE)).toBe(true)
    expect(isSectionHeaderId('shared:team')).toBe(true)
    expect(isSectionHeaderId('shared:team:folder-1')).toBe(false)
    expect(isSectionHeaderId(sectionCollapsedKey('shared:team'))).toBe(false)
    expect(sectionCollapsedKey(SECTION_PRIVATE)).not.toBe(SECTION_PRIVATE)
  })
})
