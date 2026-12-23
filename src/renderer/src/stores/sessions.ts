import { create } from 'zustand'
import {
  duplicateNode,
  findNode,
  findParentId,
  insertNode,
  isDescendant,
  moveNodes,
  newId,
  removeNodes,
  updateNode
} from '@shared/tree'
import { loginProtocol, type FolderNode, type SessionConfig, type SessionNode, type TreeNode } from '@shared/types'
import { api } from '@/lib/util'
import { toast } from './toasts'
import { t } from '@shared/i18n'
import { withImportedCommands } from '@shared/sessionTransfer'
import { copyOps, isSharedId, parseSharedId, sharedNodeId } from '@shared/sharedSessions'
import { cloneWithNewIds } from '@shared/tree'
import { isOneOffId, oneOffSession } from '@shared/oneOff'
import { confirmDialog } from './dialogs'
import { combinedTree, sharedViewFor, useShared, whenSharedApplied } from './shared'

/** Applies operations to a shared file one after another; stops at the first failure */
async function applyAll(sourceId: string, ops: Parameters<ReturnType<typeof useShared.getState>['apply']>[1][]): Promise<void> {
  for (const op of ops) if (!(await useShared.getState().apply(sourceId, op))) return
}

/** Where a node or folder lives: null for the personal tree */
function sourceOf(id: string | null): string | null {
  return id ? (parseSharedId(id)?.sourceId ?? null) : null
}

interface SessionsState {
  tree: TreeNode[]
  openFolders: string[]
  loaded: boolean
  load(): Promise<void>
  addFolder(parentId: string | null, name?: string): string
  addSession(parentId: string | null, name: string, config: SessionConfig, id?: string): string
  updateSession(id: string, name: string, config: SessionConfig): void
  rename(id: string, name: string): void
  remove(ids: string[]): void
  duplicate(id: string): string | null
  move(ids: string[], parentId: string | null, index: number): void
  setFolderOpen(id: string, open: boolean): void
  /** Appends imported nodes (with new IDs) to a folder or the top level; the toast offers to undo it */
  insertImported(parentId: string | null, nodes: TreeNode[]): void
  /** Clears the username of all sessions of the protocol with exactly one of these usernames, so they use the default. */
  useDefaultUsernameFor(usernames: string[], protocol: 'ssh' | 'rdp'): number
}

let saveChain: Promise<unknown> = Promise.resolve()

function persist(): void {
  const { tree, openFolders, loaded } = useSessions.getState()
  if (!loaded) return
  const snapshot = { version: 1 as const, tree, openFolders }
  // Sent right away, not after the previous save: the main process handles the requests in order, and a
  // change made right before the window closes must reach it. Errors are caught here, a rejected chain
  // would block every later connection.
  const saved = api.sessions.save(snapshot).then(
    (r) => {
      if (!r.ok) toast.error(t('Sessions could not be saved'), r.error)
    },
    (err: unknown) => toast.error(t('Sessions could not be saved'), String(err))
  )
  saveChain = Promise.all([saveChain, saved])
}

/** Waits until all changes, including those to shared files, have reached the main process (e.g. before connecting). */
export function whenSaved(): Promise<void> {
  return Promise.all([saveChain, whenSharedApplied()]).then(() => undefined)
}

function setTree(tree: TreeNode[]): void {
  useSessions.setState({ tree })
  persist()
}

export const useSessions = create<SessionsState>((set, get) => ({
  tree: [],
  openFolders: [],
  loaded: false,

  async load() {
    try {
      const data = await api.sessions.load()
      set({ tree: data.tree, openFolders: data.openFolders, loaded: true })
    } catch (err) {
      set({ loaded: true })
      toast.error(t('Sessions could not be loaded'), String(err))
    }
  },

  addFolder(parentId, name = t('New folder')) {
    const ref = parentId ? parseSharedId(parentId) : null
    if (ref) {
      const id = newId()
      void useShared.getState().apply(ref.sourceId, { op: 'add', parentId: ref.node, node: { kind: 'folder', id, name, children: [] } })
      get().setFolderOpen(parentId!, true)
      return sharedNodeId(ref.sourceId, id)
    }
    const node: FolderNode = { id: newId(), kind: 'folder', name, children: [] }
    const { tree } = get()
    const index = parentId ? childCount(tree, parentId) : tree.length
    setTree(insertNode(tree, parentId, index, node))
    if (parentId) get().setFolderOpen(parentId, true)
    return node.id
  },

  addSession(parentId, name, config, id = newId()) {
    const ref = parentId ? parseSharedId(parentId) : null
    if (ref) {
      void useShared.getState().apply(ref.sourceId, { op: 'add', parentId: ref.node, node: { kind: 'session', id, name, config } })
      get().setFolderOpen(parentId!, true)
      return sharedNodeId(ref.sourceId, id)
    }
    const node: SessionNode = { id, kind: 'session', name, config }
    const { tree } = get()
    const index = parentId ? childCount(tree, parentId) : tree.length
    setTree(insertNode(tree, parentId, index, node))
    if (parentId) get().setFolderOpen(parentId, true)
    return id
  },

  updateSession(id, name, config) {
    const ref = parseSharedId(id)
    if (ref) {
      const base = findNode(combinedTree([]), id)
      if (ref.node && base?.kind === 'session') {
        void useShared.getState().apply(ref.sourceId, { op: 'update', id: ref.node, name, config, base: { name: base.name, config: base.config } })
      }
      return
    }
    setTree(updateNode(get().tree, id, (n) => (n.kind === 'session' ? { ...n, name, config } : n)))
  },

  rename(id, name) {
    const trimmed = name.trim()
    if (!trimmed) return
    const ref = parseSharedId(id)
    if (ref) {
      const base = findNode(combinedTree([]), id)
      if (ref.node && base) void useShared.getState().apply(ref.sourceId, { op: 'rename', id: ref.node, name: trimmed, baseName: base.name })
      return
    }
    setTree(updateNode(get().tree, id, (n) => ({ ...n, name: trimmed })))
  },

  remove(allIds) {
    // Nodes of shared files are removed for everyone, so this is confirmed first; the top-level folder of a file is not removed here
    const sharedIds = allIds.filter((id) => parseSharedId(id)?.node)
    const ids = allIds.filter((id) => !isSharedId(id))
    if (sharedIds.length > 0) {
      void (async () => {
        const ok = await confirmDialog({
          title: t('Delete from the shared file?'),
          message: t('The selected items are deleted from the shared session file for everyone who uses it.'),
          confirmLabel: t('Delete'),
          danger: true
        })
        if (!ok) return
        const bySource = new Map<string, string[]>()
        for (const id of sharedIds) {
          const ref = parseSharedId(id)!
          bySource.set(ref.sourceId, [...(bySource.get(ref.sourceId) ?? []), ref.node!])
        }
        for (const [sourceId, nodeIds] of bySource) void useShared.getState().apply(sourceId, { op: 'remove', ids: nodeIds })
      })()
    }
    if (ids.length === 0) return
    const before = get().tree
    // Nur oberste Knoten merken (Kinder gelöschter Ordner sind ohnehin enthalten).
    const topIds = ids.filter((id) => !ids.some((o) => o !== id && isDescendant(before, o, id)))
    const removed = topIds
      .map((id) => {
        const node = findNode(before, id)
        const parentId = findParentId(before, id)
        if (!node || parentId === undefined) return null
        const siblings = parentId === null ? before : (findNode(before, parentId) as FolderNode).children
        return { node, parentId, index: siblings.findIndex((n) => n.id === id) }
      })
      .filter((x): x is { node: TreeNode; parentId: string | null; index: number } => !!x)
      .sort((a, b) => a.index - b.index)
    if (removed.length === 0) return
    setTree(removeNodes(before, new Set(topIds)))
    const label = removed.length === 1 ? t('“{name}” deleted', { name: removed[0]!.node.name }) : t('{count} items deleted', { count: removed.length })
    toast.info(label, undefined, {
      label: t('Undo'),
      run: () => {
        let tree = get().tree
        for (const r of removed) {
          if (findNode(tree, r.node.id)) continue
          const parentExists = r.parentId === null || findNode(tree, r.parentId)?.kind === 'folder'
          tree = insertNode(tree, parentExists ? r.parentId : null, r.index, r.node)
        }
        setTree(tree)
      }
    })
  },

  duplicate(id) {
    const ref = parseSharedId(id)
    if (ref) {
      const combined = combinedTree([])
      const node = findNode(combined, id)
      const parentId = findParentId(combined, id)
      if (!ref.node || !node || parentId === undefined) return null
      const ops = copyOps({ ...node, name: `${node.name} (${t('copy')})` }, parentId ? parseSharedId(parentId)!.node : null, newId)
      void applyAll(ref.sourceId, ops)
      const first = ops[0]
      return first?.op === 'add' ? sharedNodeId(ref.sourceId, first.node.id) : null
    }
    const [tree, copyId] = duplicateNode(get().tree, id)
    if (copyId) setTree(tree)
    return copyId
  },

  move(ids, parentId, index) {
    const target = sourceOf(parentId)
    // The top-level folder of a shared file cannot be moved
    const movable = ids.filter((id) => !isSharedId(id) || parseSharedId(id)?.node)
    if (movable.length === 0) return
    const sources = new Set(movable.map(sourceOf))
    if (sources.size === 1 && sources.has(target)) {
      if (target === null) {
        setTree(moveNodes(get().tree, movable, parentId, index))
      } else {
        const ref = parseSharedId(parentId!)!
        const nodeIds = movable.map((id) => parseSharedId(id)!.node!)
        void useShared.getState().apply(target, { op: 'move', ids: nodeIds, parentId: ref.node, index })
      }
      if (parentId) get().setFolderOpen(parentId, true)
      return
    }
    // Between the personal tree and a shared file (or two files) nodes are copied, never moved:
    // moving out of a shared file would delete the sessions for everyone else
    const combined = combinedTree(get().tree)
    const topIds = movable.filter((id) => !movable.some((o) => o !== id && isDescendant(combined, o, id)))
    const nodes = topIds.flatMap((id) => {
      const node = findNode(combined, id)
      // A command from a shared file is still shown before it runs, wherever the session is copied to
      return node ? [isSharedId(id) ? withImportedCommands(node) : node] : []
    })
    if (target === null) {
      let tree = get().tree
      nodes.forEach((n, i) => {
        tree = insertNode(tree, parentId, index + i, cloneWithNewIds(n))
      })
      setTree(tree)
    } else {
      const view = sharedViewFor(parentId)
      if (!view?.writable) return
      const ref = parseSharedId(parentId!)!
      void applyAll(target, nodes.flatMap((n) => copyOps(n, ref.node, newId)))
    }
    if (parentId) get().setFolderOpen(parentId, true)
    toast.info(nodes.length === 1 ? t('“{name}” copied', { name: nodes[0]!.name }) : t('{count} items copied', { count: nodes.length }))
  },

  useDefaultUsernameFor(usernames, protocol) {
    const names = new Set(usernames.map((u) => u.trim()).filter(Boolean))
    if (names.size === 0) return 0
    let count = 0
    const walk = (nodes: readonly TreeNode[]): TreeNode[] =>
      nodes.map((n) => {
        if (n.kind === 'folder') return { ...n, children: walk(n.children) }
        if (loginProtocol(n.config.protocol) !== protocol || n.config.credential || !names.has(n.config.username.trim())) return n
        count++
        return { ...n, config: { ...n.config, username: '' } }
      })
    const tree = walk(get().tree)
    if (count > 0) setTree(tree)
    return count
  },

  insertImported(parentId, nodes) {
    if (nodes.length === 0) return
    const ref = parentId ? parseSharedId(parentId) : null
    if (ref) {
      void applyAll(ref.sourceId, nodes.flatMap((n) => copyOps(n, ref.node, newId)))
      get().setFolderOpen(parentId!, true)
      toast.success(t('Sessions imported'))
      return
    }
    let tree = get().tree
    const parentExists = parentId !== null && findNode(tree, parentId)?.kind === 'folder'
    const target = parentExists ? parentId : null
    for (const node of nodes) {
      const index = target ? childCount(tree, target) : tree.length
      tree = insertNode(tree, target, index, node)
    }
    setTree(tree)
    if (target) get().setFolderOpen(target, true)
    // Show the content of the folder created for the import
    if (nodes.length === 1 && nodes[0]!.kind === 'folder') get().setFolderOpen(nodes[0]!.id, true)
    const ids = nodes.map((n) => n.id)
    toast.info(t('Sessions imported'), undefined, {
      label: t('Undo'),
      run: () => setTree(removeNodes(get().tree, new Set(ids)))
    })
  },

  setFolderOpen(id, open) {
    const current = get().openFolders
    const has = current.includes(id)
    if (open === has) return
    set({ openFolders: open ? [...current, id] : current.filter((x) => x !== id) })
    persist()
  }
}))

function childCount(tree: readonly TreeNode[], parentId: string): number {
  const p = findNode(tree, parentId)
  return p && p.kind === 'folder' ? p.children.length : 0
}

export function getSession(id: string): SessionNode | undefined {
  if (isOneOffId(id)) return oneOffSession(id)
  const n = findNode(combinedTree(useSessions.getState().tree), id)
  return n?.kind === 'session' ? n : undefined
}

/** Ordner, in den "Neu" eingefügt werden soll: Ordner selbst oder Elternordner einer Session. */
export function targetFolderFor(id: string | null): string | null {
  if (!id) return null
  const tree = combinedTree(useSessions.getState().tree)
  const node = findNode(tree, id)
  if (!node) return null
  if (node.kind === 'folder') return node.id
  return findParentId(tree, id) ?? null
}
