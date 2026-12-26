import { create } from 'zustand'
import { paneIds } from '@shared/layout'
import { getEntry, setInputTargets } from '@/lib/terminals'
import { isStream, useTabs, type TabsState } from './tabs'

/**
 * Input for all terminals of a split view: what is typed or pasted in one of them goes to the visible
 * terminal of every group. Never saved, and it ends as soon as the view is no longer split.
 */
interface BroadcastState {
  on: boolean
  /** Terminals the user left out */
  excluded: ReadonlySet<string>
  setOn(on: boolean): void
  setExcluded(termId: string, excluded: boolean): void
}

export const useBroadcast = create<BroadcastState>((set, get) => ({
  on: false,
  excluded: new Set(),
  setOn: (on) => set({ on: on && canBroadcast(), excluded: new Set() }),
  setExcluded(termId, excluded) {
    const next = new Set(get().excluded)
    if (excluded) next.add(termId)
    else next.delete(termId)
    set({ excluded: next })
  }
}))

/** Terminals only: remote desktops, actions, editors and file tabs never receive input from other terminals */
function isShell(termId: string, s: TabsState): boolean {
  const term = s.terms[termId]
  const kind = term && s.conns[term.connId]?.kind
  return !!term && !term.action && !term.editor && !term.files && !!kind && (kind === 'ssh' || kind === 'local' || isStream({ kind }))
}

/** The visible shells of all groups */
export function visibleShells(s: TabsState = useTabs.getState()): string[] {
  if (!s.layout) return []
  return paneIds(s.layout).flatMap((id) => {
    const active = s.groups[id]?.active
    return active && isShell(active, s) ? [active] : []
  })
}

/** Whether the terminal currently gets the input for all terminals */
export function useReceivesInput(termId: string): boolean {
  const broadcast = useBroadcast((s) => s.on && !s.excluded.has(termId))
  return useTabs((s) => broadcast && visibleShells(s).includes(termId))
}

export function canBroadcast(s: TabsState = useTabs.getState()): boolean {
  return visibleShells(s).length > 1
}

setInputTargets((termId) => {
  const { on, excluded } = useBroadcast.getState()
  if (!on || excluded.has(termId)) return [termId]
  const shells = visibleShells()
  return shells.includes(termId) ? shells.filter((id) => id === termId || (!excluded.has(id) && getEntry(id)?.state === 'live')) : [termId]
})

useTabs.subscribe((s) => {
  if (useBroadcast.getState().on && !canBroadcast(s)) useBroadcast.getState().setOn(false)
})
