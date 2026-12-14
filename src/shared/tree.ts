import type { FolderNode, SessionNode, TreeNode, TreeSort } from './types'

/** Alle Funktionen hier sind rein (verändern den Eingabebaum nicht). */

export function newId(): string {
  return globalThis.crypto.randomUUID()
}

export function findNode(tree: readonly TreeNode[], id: string): TreeNode | undefined {
  for (const node of tree) {
    if (node.id === id) return node
    if (node.kind === 'folder') {
      const found = findNode(node.children, id)
      if (found) return found
    }
  }
  return undefined
}

/** Liefert die ID des Elternordners (null = Wurzel) oder undefined, wenn nicht gefunden. */
export function findParentId(
  tree: readonly TreeNode[],
  id: string,
  parentId: string | null = null
): string | null | undefined {
  for (const node of tree) {
    if (node.id === id) return parentId
    if (node.kind === 'folder') {
      const found = findParentId(node.children, id, node.id)
      if (found !== undefined) return found
    }
  }
  return undefined
}

export function isDescendant(tree: readonly TreeNode[], ancestorId: string, id: string): boolean {
  const ancestor = findNode(tree, ancestorId)
  if (!ancestor || ancestor.kind !== 'folder') return false
  return findNode(ancestor.children, id) !== undefined
}

function mapChildren(
  tree: readonly TreeNode[],
  parentId: string | null,
  fn: (children: readonly TreeNode[]) => TreeNode[]
): TreeNode[] {
  if (parentId === null) return fn(tree)
  return tree.map((node) => {
    if (node.kind !== 'folder') return node
    if (node.id === parentId) return { ...node, children: fn(node.children) }
    return { ...node, children: mapChildren(node.children, parentId, fn) }
  })
}

export function insertNode(
  tree: readonly TreeNode[],
  parentId: string | null,
  index: number,
  node: TreeNode
): TreeNode[] {
  if (parentId !== null) {
    const parent = findNode(tree, parentId)
    if (!parent || parent.kind !== 'folder') return insertNode(tree, null, tree.length, node)
  }
  return mapChildren(tree, parentId, (children) => {
    const copy = [...children]
    const i = Math.max(0, Math.min(index, copy.length))
    copy.splice(i, 0, node)
    return copy
  })
}

export function removeNodes(tree: readonly TreeNode[], ids: ReadonlySet<string>): TreeNode[] {
  const result: TreeNode[] = []
  for (const node of tree) {
    if (ids.has(node.id)) continue
    if (node.kind === 'folder') result.push({ ...node, children: removeNodes(node.children, ids) })
    else result.push(node)
  }
  return result
}

export function updateNode(
  tree: readonly TreeNode[],
  id: string,
  fn: (node: TreeNode) => TreeNode
): TreeNode[] {
  return tree.map((node) => {
    if (node.id === id) return fn(node)
    if (node.kind === 'folder') return { ...node, children: updateNode(node.children, id, fn) }
    return node
  })
}

/**
 * Verschiebt Knoten an Position `index` im Ordner `parentId`.
 * `index` bezieht sich – wie bei react-arborist – auf die Kinderliste VOR dem Entfernen.
 */
export function moveNodes(
  tree: readonly TreeNode[],
  ids: readonly string[],
  parentId: string | null,
  index: number
): TreeNode[] {
  // Ziel darf weder einer der Knoten selbst noch ein Nachfahre davon sein.
  if (parentId !== null) {
    for (const id of ids) {
      if (id === parentId || isDescendant(tree, id, parentId)) return [...tree]
    }
  }
  // Nur "oberste" Knoten verschieben (wenn Ordner + Kind gewählt sind, nur Ordner).
  const topIds = ids.filter((id) => !ids.some((other) => other !== id && isDescendant(tree, other, id)))
  const nodes = topIds.map((id) => findNode(tree, id)).filter((n): n is TreeNode => !!n)
  if (nodes.length === 0) return [...tree]

  const targetChildren =
    parentId === null
      ? tree
      : (() => {
          const p = findNode(tree, parentId)
          return p && p.kind === 'folder' ? p.children : undefined
        })()
  if (!targetChildren) return [...tree]

  const idSet = new Set(topIds)
  let adjusted = index
  targetChildren.forEach((child, i) => {
    if (i < index && idSet.has(child.id)) adjusted--
  })

  let result = removeNodes(tree, idSet)
  nodes.forEach((node, offset) => {
    result = insertNode(result, parentId, adjusted + offset, node)
  })
  return result
}

/** Tiefe Kopie mit neuen IDs. */
export function cloneWithNewIds(node: TreeNode): TreeNode {
  if (node.kind === 'folder') {
    return { ...node, id: newId(), children: node.children.map(cloneWithNewIds) }
  }
  return { ...node, id: newId(), config: { ...node.config } }
}

/** Fügt eine Kopie direkt hinter dem Original ein. Gibt [neuer Baum, neue ID] zurück. */
export function duplicateNode(tree: readonly TreeNode[], id: string): [TreeNode[], string | null] {
  const node = findNode(tree, id)
  const parentId = findParentId(tree, id)
  if (!node || parentId === undefined) return [[...tree], null]
  const copy = cloneWithNewIds(node)
  copy.name = `${node.name} (Kopie)`
  const siblings = parentId === null ? tree : (findNode(tree, parentId) as FolderNode).children
  const index = siblings.findIndex((n) => n.id === id) + 1
  return [insertNode(tree, parentId, index, copy), copy.id]
}

export function allSessions(tree: readonly TreeNode[]): SessionNode[] {
  const out: SessionNode[] = []
  const walk = (nodes: readonly TreeNode[]): void => {
    for (const n of nodes) {
      if (n.kind === 'session') out.push(n)
      else walk(n.children)
    }
  }
  walk(tree)
  return out
}

export function allIds(tree: readonly TreeNode[]): string[] {
  const out: string[] = []
  const walk = (nodes: readonly TreeNode[]): void => {
    for (const n of nodes) {
      out.push(n.id)
      if (n.kind === 'folder') walk(n.children)
    }
  }
  walk(tree)
  return out
}

/** Pfad der Ordnernamen bis zum Knoten (für Anzeige, z. B. "Kunden / Web"). */
export function folderPath(tree: readonly TreeNode[], id: string): string[] {
  const walk = (nodes: readonly TreeNode[], trail: string[]): string[] | null => {
    for (const n of nodes) {
      if (n.id === id) return trail
      if (n.kind === 'folder') {
        const r = walk(n.children, [...trail, n.name])
        if (r) return r
      }
    }
    return null
  }
  return walk(tree, []) ?? []
}

/** Stellt sicher, dass jede ID eindeutig ist (schützt vor manuell bearbeiteten Dateien). */
export function ensureUniqueIds(tree: readonly TreeNode[]): TreeNode[] {
  const seen = new Set<string>()
  const fix = (nodes: readonly TreeNode[]): TreeNode[] =>
    nodes.map((n) => {
      const id = seen.has(n.id) ? newId() : n.id
      seen.add(id)
      if (n.kind === 'folder') return { ...n, id, children: fix(n.children) }
      return { ...n, id }
    })
  return fix(tree)
}

/**
 * Order for display: on every level by name (natural order, case-insensitive), sessions before
 * folders or the other way round. 'manual' returns the tree unchanged. Equal names keep the saved order.
 */
export function sortTree(tree: readonly TreeNode[], mode: TreeSort, locale?: string): TreeNode[] {
  if (mode === 'manual') return [...tree]
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const rank = (n: TreeNode): number => ((n.kind === 'folder') === (mode === 'name-folders-first') ? 0 : 1)
  const sortLevel = (nodes: readonly TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => (n.kind === 'folder' ? { ...n, children: sortLevel(n.children) } : n))
      .sort((a, b) => rank(a) - rank(b) || collator.compare(a.name, b.name))
  return sortLevel(tree)
}
