/** Layout-Baum für geteilte Terminal-Bereiche innerhalb eines Tabs. */

export type SplitDirection = 'horizontal' | 'vertical'

export type PaneLayout =
  | { type: 'pane'; id: string }
  | { type: 'split'; id: string; direction: SplitDirection; children: [PaneLayout, PaneLayout] }

export function paneIds(layout: PaneLayout): string[] {
  if (layout.type === 'pane') return [layout.id]
  return [...paneIds(layout.children[0]), ...paneIds(layout.children[1])]
}

/**
 * Teilt den Bereich `paneId`. Der neue Bereich erscheint rechts bzw. unten
 * (`position: 'after'`) oder links bzw. oben (`'before'`).
 */
export function splitPane(
  layout: PaneLayout,
  paneId: string,
  newPaneId: string,
  direction: SplitDirection,
  splitId: string,
  position: 'before' | 'after' = 'after'
): PaneLayout {
  if (layout.type === 'pane') {
    if (layout.id !== paneId) return layout
    const fresh: PaneLayout = { type: 'pane', id: newPaneId }
    return {
      type: 'split',
      id: splitId,
      direction,
      children: position === 'after' ? [layout, fresh] : [fresh, layout]
    }
  }
  return {
    ...layout,
    children: [
      splitPane(layout.children[0], paneId, newPaneId, direction, splitId, position),
      splitPane(layout.children[1], paneId, newPaneId, direction, splitId, position)
    ]
  }
}

/** Liegt der Bereich am oberen Rand des Fensters? (für Fensterziehbereich/Abstände) */
export function edgesOf(layout: PaneLayout, paneId: string): { top: boolean; left: boolean; right: boolean } {
  const walk = (node: PaneLayout, top: boolean, left: boolean, right: boolean): { top: boolean; left: boolean; right: boolean } | null => {
    if (node.type === 'pane') return node.id === paneId ? { top, left, right } : null
    const [a, b] = node.children
    if (node.direction === 'horizontal') return walk(a, top, left, false) ?? walk(b, top, false, right)
    return walk(a, top, left, right) ?? walk(b, false, left, right)
  }
  return walk(layout, true, true, true) ?? { top: false, left: false, right: false }
}

/** Entfernt einen Bereich. Gibt null zurück, wenn es der letzte war. */
export function removePane(layout: PaneLayout, paneId: string): PaneLayout | null {
  if (layout.type === 'pane') return layout.id === paneId ? null : layout
  const [a, b] = layout.children
  const na = removePane(a, paneId)
  const nb = removePane(b, paneId)
  if (na === null) return nb
  if (nb === null) return na
  if (na === a && nb === b) return layout
  return { ...layout, children: [na, nb] }
}

/** Nachbar-Bereich in Lesereihenfolge (für Fokus nach dem Schließen). */
export function neighborPane(layout: PaneLayout, paneId: string): string | null {
  const ids = paneIds(layout)
  const i = ids.indexOf(paneId)
  if (i === -1) return ids[0] ?? null
  return ids[i + 1] ?? ids[i - 1] ?? null
}
