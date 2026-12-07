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
import type { FolderNode, Protocol, SessionConfig, SessionNode, TreeNode } from '@shared/types'
import { api } from '@/lib/util'
import { toast } from './toasts'
import { t } from '@shared/i18n'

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
  useDefaultUsernameFor(usernames: string[], protocol: Protocol): number
}

let saveChain: Promise<unknown> = Promise.resolve()

function persist(): void {
  const { tree, openFolders, loaded } = useSessions.getState()
  if (!loaded) return
  const snapshot = { version: 1 as const, tree, openFolders }
  saveChain = saveChain.then(async () => {
    // Fehler hier abfangen: Eine abgelehnte Kette würde sonst jedes spätere Verbinden blockieren.
    try {
      const r = await api.sessions.save(snapshot)
      if (!r.ok) toast.error(t('Sessions could not be saved'), r.error)
    } catch (err) {
      toast.error(t('Sessions could not be saved'), String(err))
    }
  })
}

/** Wartet, bis alle Änderungen beim Main-Prozess angekommen sind (z. B. vor dem Verbinden). */
export function whenSaved(): Promise<void> {
  return saveChain.then(() => undefined)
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
    const node: FolderNode = { id: newId(), kind: 'folder', name, children: [] }
    const { tree } = get()
    const index = parentId ? childCount(tree, parentId) : tree.length
    setTree(insertNode(tree, parentId, index, node))
    if (parentId) get().setFolderOpen(parentId, true)
    return node.id
  },

  addSession(parentId, name, config, id = newId()) {
    const node: SessionNode = { id, kind: 'session', name, config }
    const { tree } = get()
    const index = parentId ? childCount(tree, parentId) : tree.length
    setTree(insertNode(tree, parentId, index, node))
    if (parentId) get().setFolderOpen(parentId, true)
    return id
  },

  updateSession(id, name, config) {
    setTree(updateNode(get().tree, id, (n) => (n.kind === 'session' ? { ...n, name, config } : n)))
  },

  rename(id, name) {
    const trimmed = name.trim()
    if (!trimmed) return
    setTree(updateNode(get().tree, id, (n) => ({ ...n, name: trimmed })))
  },

  remove(ids) {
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
    const [tree, copyId] = duplicateNode(get().tree, id)
    if (copyId) setTree(tree)
    return copyId
  },

  move(ids, parentId, index) {
    setTree(moveNodes(get().tree, ids, parentId, index))
    if (parentId) get().setFolderOpen(parentId, true)
  },

  useDefaultUsernameFor(usernames, protocol) {
    const names = new Set(usernames.map((u) => u.trim()).filter(Boolean))
    if (names.size === 0) return 0
    let count = 0
    const walk = (nodes: readonly TreeNode[]): TreeNode[] =>
      nodes.map((n) => {
        if (n.kind === 'folder') return { ...n, children: walk(n.children) }
        if (n.config.protocol !== protocol || !names.has(n.config.username.trim())) return n
        count++
        return { ...n, config: { ...n.config, username: '' } }
      })
    const tree = walk(get().tree)
    if (count > 0) setTree(tree)
    return count
  },

  insertImported(parentId, nodes) {
    if (nodes.length === 0) return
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
  const n = findNode(useSessions.getState().tree, id)
  return n?.kind === 'session' ? n : undefined
}

/** Ordner, in den "Neu" eingefügt werden soll: Ordner selbst oder Elternordner einer Session. */
export function targetFolderFor(id: string | null): string | null {
  if (!id) return null
  const tree = useSessions.getState().tree
  const node = findNode(tree, id)
  if (!node) return null
  if (node.kind === 'folder') return node.id
  return findParentId(tree, id) ?? null
}
