import { z } from 'zod'
import { withoutCredential } from './sessionTransfer'
import { findNode, findParentId, insertNode, isDescendant, moveNodes, removeNodes, updateNode } from './tree'
import { SessionConfigSchema, type FolderNode, type SessionConfig, type SharedSource, type TreeNode } from './types'

export { SHARED_SOURCES_MAX, SharedSourceSchema, type SharedSource } from './types'

/**
 * Shared session files: session files on a network drive (SMB, NFS …) that several people use.
 *
 * Each source appears as its own folder in the "Shared" section of the session list (see treeSections.ts). The file has the
 * export format (see sessionTransfer.ts) and contains no secrets; passwords are saved per user under
 * the prefixed session ID. Changes are not written as a whole tree but as single operations that are
 * applied to the current content of the file, so that people who change different sessions at the
 * same time do not overwrite each other. An operation on a node that someone else changed in the
 * meantime is refused as a conflict.
 */

export type SharedStatus = 'ok' | 'offline' | 'invalid'

/** State of a source as the user interface shows it; the tree has prefixed IDs */
export interface SharedSourceView {
  id: string
  name: string
  path: string
  status: SharedStatus
  /** The current user may change the file (checked by opening it for writing) */
  writable: boolean
  /** Why the file is offline or invalid; the tree is then the last copy that could be read */
  error?: string
  tree: TreeNode[]
}

const PREFIX = 'shared:'

/** ID of the top-level folder of a source */
export function sharedRootId(sourceId: string): string {
  return `${PREFIX}${sourceId}`
}

export function isSharedId(id: string): boolean {
  return id.startsWith(PREFIX)
}

/**
 * A session from a shared file that the user does not trust (see SharedSource.trusted). Everyone who can write such a
 * file decides the host and start command of its sessions, so LinTerm does not send the saved password of the default
 * credentials there, asks before a start command runs and refuses key files on other computers. A session of a file
 * that is no longer in the settings counts as untrusted.
 */
export function isUntrustedShared(id: string, sources: readonly SharedSource[]): boolean {
  const parsed = parseSharedId(id)
  if (!parsed) return isSharedId(id)
  return sources.find((s) => s.id === parsed.sourceId)?.trusted !== true
}

/** Splits a prefixed ID: node null for the top-level folder of the source */
export function parseSharedId(id: string): { sourceId: string; node: string | null } | null {
  if (!isSharedId(id)) return null
  const rest = id.slice(PREFIX.length)
  const i = rest.indexOf(':')
  if (i < 0) return rest ? { sourceId: rest, node: null } : null
  const sourceId = rest.slice(0, i)
  const node = rest.slice(i + 1)
  return sourceId && node ? { sourceId, node } : null
}

export function sharedNodeId(sourceId: string, id: string): string {
  return `${PREFIX}${sourceId}:${id}`
}

/** Prefix for the IDs (and saved passwords) of all sessions of a source */
export function sharedIdPrefix(sourceId: string): string {
  return `${PREFIX}${sourceId}:`
}

/** Gives every node a prefixed ID, so that IDs of different sources and personal sessions never collide */
export function prefixTree(sourceId: string, tree: readonly TreeNode[]): TreeNode[] {
  return tree.map((n) =>
    n.kind === 'folder'
      ? { ...n, id: sharedNodeId(sourceId, n.id), children: prefixTree(sourceId, n.children) }
      : { ...n, id: sharedNodeId(sourceId, n.id) }
  )
}

/** Removes the prefix again; nodes of other sources keep their ID (they are refused by the schema checks) */
export function unprefixTree(sourceId: string, tree: readonly TreeNode[]): TreeNode[] {
  const p = sharedIdPrefix(sourceId)
  const strip = (id: string): string => (id.startsWith(p) ? id.slice(p.length) : id)
  return tree.map((n) =>
    n.kind === 'folder' ? { ...n, id: strip(n.id), children: unprefixTree(sourceId, n.children) } : { ...n, id: strip(n.id) }
  )
}

/** The top-level folder of a source as shown in the tree */
export function sharedRootFolder(view: SharedSourceView): FolderNode {
  return { id: sharedRootId(view.id), kind: 'folder', name: view.name, children: view.tree }
}

/* ------------------------------------------------------------------ */
/* Operations                                                          */
/* ------------------------------------------------------------------ */

const NodeId = z.string().min(1).max(200)
const Name = z.string().trim().min(1).max(200)

const NewNodeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), id: NodeId, name: Name, config: SessionConfigSchema }),
  z.object({ kind: z.literal('folder'), id: NodeId, name: Name, children: z.array(z.never()).max(0) })
])

/**
 * One change of a shared file. IDs are without prefix; parentId null is the top level of the file.
 * "base" is the state the user saw; if the file has another state now, the change is a conflict.
 */
export const SharedOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), parentId: NodeId.nullable(), node: NewNodeSchema }),
  z.object({
    op: z.literal('update'),
    id: NodeId,
    name: Name,
    config: SessionConfigSchema,
    base: z.object({ name: z.string().max(200), config: SessionConfigSchema })
  }),
  z.object({ op: z.literal('rename'), id: NodeId, name: Name, baseName: z.string().max(200) }),
  z.object({ op: z.literal('remove'), ids: z.array(NodeId).min(1).max(5000) }),
  z.object({ op: z.literal('move'), ids: z.array(NodeId).min(1).max(5000), parentId: NodeId.nullable(), index: z.number().int().min(0).max(1_000_000) })
])
export type SharedOp = z.infer<typeof SharedOpSchema>

export type ApplyResult = { ok: true; tree: TreeNode[] } | { ok: false; conflict: true }

function sameConfig(a: SessionConfig, b: SessionConfig): boolean {
  // Parse both, so that fields filled with defaults compare equal; key order does not matter
  const norm = (c: SessionConfig): string => {
    const p = SessionConfigSchema.parse(c) as Record<string, unknown>
    return JSON.stringify(Object.keys(p).sort().map((k) => [k, p[k]]))
  }
  return norm(a) === norm(b)
}

/** Applies an operation to the current tree of the file (pure). */
export function applySharedOp(tree: readonly TreeNode[], op: SharedOp): ApplyResult {
  const conflict = { ok: false, conflict: true } as const
  const parentOk = (id: string | null): boolean => id === null || findNode(tree, id)?.kind === 'folder'
  switch (op.op) {
    case 'add': {
      if (!parentOk(op.parentId) || findNode(tree, op.node.id)) return conflict
      const parent = op.parentId ? (findNode(tree, op.parentId) as FolderNode) : null
      const index = parent ? parent.children.length : tree.length
      // Credential profiles exist only in the settings of one user: a session copied from the personal tree loses its reference
      const node: TreeNode = op.node.kind === 'folder' ? { ...op.node, children: [] } : { ...op.node, config: withoutCredential(op.node.config) }
      return { ok: true, tree: insertNode(tree, op.parentId, index, node) }
    }
    case 'update': {
      const node = findNode(tree, op.id)
      if (node?.kind !== 'session' || node.name !== op.base.name || !sameConfig(node.config, op.base.config)) return conflict
      return {
        ok: true,
        tree: updateNode(tree, op.id, (n) => (n.kind === 'session' ? { ...n, name: op.name, config: withoutCredential(op.config) } : n))
      }
    }
    case 'rename': {
      const node = findNode(tree, op.id)
      if (!node || node.name !== op.baseName) return conflict
      return { ok: true, tree: updateNode(tree, op.id, (n) => ({ ...n, name: op.name })) }
    }
    case 'remove':
      // Nodes that are already gone were removed by someone else; that is the wanted result
      return { ok: true, tree: removeNodes(tree, new Set(op.ids)) }
    case 'move': {
      if (!parentOk(op.parentId)) return conflict
      if (op.ids.some((id) => findParentId(tree, id) === undefined)) return conflict
      if (op.parentId && op.ids.some((id) => id === op.parentId || isDescendant(tree, id, op.parentId!))) return conflict
      return { ok: true, tree: moveNodes(tree, op.ids, op.parentId, op.index) }
    }
  }
}

/**
 * Operations that add a copy of a node (with new IDs, folders including their content) to a shared file.
 * They have to be applied in order: each folder is added before its content.
 */
export function copyOps(node: TreeNode, parentId: string | null, newId: () => string): SharedOp[] {
  const id = newId()
  if (node.kind === 'session') return [{ op: 'add', parentId, node: { kind: 'session', id, name: node.name, config: node.config } }]
  return [
    { op: 'add', parentId, node: { kind: 'folder', id, name: node.name, children: [] } },
    ...node.children.flatMap((c) => copyOps(c, id, newId))
  ]
}
