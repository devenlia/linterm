/** Pure logic for the tabs of a group: pinned tabs and closing several tabs at once. */

export type CloseScope = 'others' | 'left' | 'right'

/** Pinned tabs first; the order within the pinned and within the other tabs stays the same. */
export function pinnedFirst(tabs: readonly string[], isPinned: (id: string) => boolean): string[] {
  return [...tabs.filter((id) => isPinned(id)), ...tabs.filter((id) => !isPinned(id))]
}

/** Tabs that are closed for a command on the tab `id`. Pinned tabs and the tab itself always stay open. */
export function tabsToClose(tabs: readonly string[], id: string, scope: CloseScope, isPinned: (id: string) => boolean): string[] {
  const at = tabs.indexOf(id)
  if (at === -1) return []
  return tabs.filter((other, i) => other !== id && !isPinned(other) && (scope === 'others' || (scope === 'left' ? i < at : i > at)))
}
