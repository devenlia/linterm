import { describe, expect, it } from 'vitest'
import {
  isSectionId,
  SECTION_PRIVATE,
  SECTION_SHARED,
  sectionCollapsedKey,
  storedParentId,
  withoutSections,
  withSections
} from '@shared/treeSections'
import type { TreeNode } from '@shared/types'

const folder = (id: string, children: TreeNode[] = []): TreeNode => ({ id, kind: 'folder', name: id, children })
const labels = { private: 'Private', shared: 'Shared' }

describe('session list sections', () => {
  it('shows no sections without shared files', () => {
    const personal = [folder('a'), folder('b')]
    expect(withSections(personal, [], labels)).toBe(personal)
  })

  it('puts personal sessions and shared files into the sections "Private" and "Shared"', () => {
    const personal = [folder('a')]
    const shared = [folder('shared:team')]
    const tree = withSections(personal, shared, labels)
    expect(tree.map((n) => [n.id, n.name])).toEqual([
      [SECTION_PRIVATE, 'Private'],
      [SECTION_SHARED, 'Shared']
    ])
    expect(tree[0]!.kind === 'folder' && tree[0]!.children).toEqual(personal)
    expect(tree[1]!.kind === 'folder' && tree[1]!.children).toEqual(shared)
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

  it('recognizes section IDs and keeps the collapsed marker apart from folder IDs', () => {
    expect(isSectionId(SECTION_PRIVATE)).toBe(true)
    expect(isSectionId(SECTION_SHARED)).toBe(true)
    expect(isSectionId('shared:team')).toBe(false)
    expect(isSectionId(null)).toBe(false)
    expect(sectionCollapsedKey(SECTION_SHARED)).not.toBe(SECTION_SHARED)
  })
})
