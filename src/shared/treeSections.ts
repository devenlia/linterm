import type { TreeNode } from './types'
import { isSharedId, parseSharedId } from './sharedSessions'

/**
 * Sections of the session list: once shared session files are set up, the list is split into
 * "Private" (the personal sessions) and one section per shared file, each showing the contents of
 * the file directly. The "Private" section is a folder node with a fixed ID that exists only in the
 * displayed tree, never in sessions.json; the section of a shared file is the file's top-level folder.
 * Without shared files the list has no sections.
 */

export const SECTION_PRIVATE = 'section:private'

/** The "Private" section (a node that exists only in the displayed tree) */
export function isSectionId(id: string | null | undefined): id is typeof SECTION_PRIVATE {
  return id === SECTION_PRIVATE
}

/** Top-level folder of a shared file, shown as a section header */
export function isSharedRootId(id: string | null | undefined): boolean {
  return !!id && isSharedId(id) && !parseSharedId(id)?.node
}

/** Node shown as a section header: "Private" or a shared file */
export function isSectionHeaderId(id: string | null | undefined): boolean {
  return isSectionId(id) || isSharedRootId(id)
}

/**
 * Entry in the list of open folders (sessions.json) that marks a section as collapsed.
 * Sections are open unless the user collapsed them.
 */
export function sectionCollapsedKey(id: string): string {
  return `${id}:collapsed`
}

/** Tree as shown: "Private" followed by one section per shared file, or only the personal sessions */
export function withSections(personal: TreeNode[], sharedRoots: TreeNode[], labels: { private: string }): TreeNode[] {
  if (sharedRoots.length === 0) return personal
  return [{ id: SECTION_PRIVATE, kind: 'folder', name: labels.private, children: personal }, ...sharedRoots]
}

/** The tree without the "Private" level: personal sessions followed by the shared files */
export function withoutSections(tree: readonly TreeNode[]): TreeNode[] {
  return tree.flatMap((n) => (isSectionId(n.id) && n.kind === 'folder' ? n.children : [n]))
}

/** Parent folder for the stored tree: the "Private" section is the top level of the personal sessions */
export function storedParentId(parentId: string | null): string | null {
  return parentId === SECTION_PRIVATE ? null : parentId
}
