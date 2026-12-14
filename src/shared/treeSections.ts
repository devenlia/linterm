import type { FolderNode, TreeNode } from './types'

/**
 * Sections of the session list: once shared session files are set up, the list is split into
 * "Private" (the personal sessions) and "Shared" (one folder per shared file). The sections are
 * folder nodes with fixed IDs that exist only in the displayed tree, never in sessions.json.
 * Without shared files the list has no sections.
 */

export const SECTION_PRIVATE = 'section:private'
export const SECTION_SHARED = 'section:shared'
export type SectionId = typeof SECTION_PRIVATE | typeof SECTION_SHARED

export function isSectionId(id: string | null | undefined): id is SectionId {
  return id === SECTION_PRIVATE || id === SECTION_SHARED
}

/**
 * Entry in the list of open folders (sessions.json) that marks a section as collapsed.
 * Sections are open unless the user collapsed them.
 */
export function sectionCollapsedKey(id: SectionId): string {
  return `${id}:collapsed`
}

/** Tree as shown: personal sessions and shared files in sections, or only the personal sessions */
export function withSections(
  personal: TreeNode[],
  sharedRoots: TreeNode[],
  labels: { private: string; shared: string }
): TreeNode[] {
  if (sharedRoots.length === 0) return personal
  const section = (id: SectionId, name: string, children: TreeNode[]): FolderNode => ({ id, kind: 'folder', name, children })
  return [section(SECTION_PRIVATE, labels.private, personal), section(SECTION_SHARED, labels.shared, sharedRoots)]
}

/** The tree without the section level: personal sessions followed by the shared files */
export function withoutSections(tree: readonly TreeNode[]): TreeNode[] {
  return tree.flatMap((n) => (isSectionId(n.id) && n.kind === 'folder' ? n.children : [n]))
}

/** Parent folder for the stored tree: the "Private" section is the top level of the personal sessions */
export function storedParentId(parentId: string | null): string | null {
  return parentId === SECTION_PRIVATE ? null : parentId
}
