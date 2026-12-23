import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { stepIndex, typeAheadIndex } from '@shared/fileNav'
import type { RemoteEntry } from '@shared/types'

export interface FileSelection {
  selected: ReadonlySet<string>
  /** The ".." entry is highlighted (it is never part of the selection) */
  parentActive: boolean
  listRef: RefObject<HTMLDivElement | null>
  /** Rows as the keyboard sees them, set on every render: the ".." entry, then the entries */
  setRows: (entries: readonly RemoteEntry[], hasParent: boolean) => void
  /** Click with Shift (range) or Ctrl/Cmd (single entries) */
  click: (e: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>, entry: RemoteEntry) => void
  /** Selects one entry and scrolls to it */
  select: (entry: RemoteEntry) => void
  selectParent: () => void
  selectAll: () => void
  clear: () => void
  /** Arrow keys, Home/End and type-ahead. Returns whether the key was handled. */
  navigateByKey: (e: KeyboardEvent) => boolean
}

interface State {
  selected: ReadonlySet<string>
  /** Fixed end of a range */
  anchor: string | null
  /** Row the keyboard moves from (the last selected entry; Shift+arrow extends from `anchor` to it) */
  lead: string | null
  parentActive: boolean
}
const NONE: State = { selected: new Set(), anchor: null, lead: null, parentActive: false }

/** Selection of a file list by mouse and keyboard. The rows have the test IDs `<prefix>-entry-<name>`. */
export function useFileSelection(prefix: string, rowHeight = 26): FileSelection {
  const [state, setState] = useState<State>(NONE)
  const stateRef = useRef(state)
  stateRef.current = state
  const rows = useRef<{ entries: readonly RemoteEntry[]; hasParent: boolean }>({ entries: [], hasParent: false })
  const typeAhead = useRef({ text: '', at: 0 })
  const listRef = useRef<HTMLDivElement>(null)

  const setRows = useCallback((entries: readonly RemoteEntry[], hasParent: boolean) => {
    rows.current = { entries, hasParent }
  }, [])
  const clear = useCallback(() => setState(NONE), [])

  const actions = useMemo(() => {
    const indexOf = (path: string | null): number => (path ? rows.current.entries.findIndex((x) => x.path === path) : -1)

    const scrollTo = (testId: string): void => {
      requestAnimationFrame(() => {
        const list = listRef.current
        const row = list && [...list.querySelectorAll<HTMLElement>('[data-testid]')].find((el) => el.dataset.testid === testId)
        row?.scrollIntoView({ block: 'nearest' })
      })
    }
    const only = (entry: RemoteEntry): State => ({ selected: new Set([entry.path]), anchor: entry.path, lead: entry.path, parentActive: false })
    /** From the anchor to `index`; null without an anchor */
    const range = (index: number): State | null => {
      const { anchor } = stateRef.current
      const a = indexOf(anchor)
      const entry = rows.current.entries[index]
      if (a === -1 || !entry) return null
      const [from, to] = a < index ? [a, index] : [index, a]
      return { selected: new Set(rows.current.entries.slice(from, to + 1).map((x) => x.path)), anchor, lead: entry.path, parentActive: false }
    }

    const click: FileSelection['click'] = (e, entry) => {
      const extended = e.shiftKey ? range(indexOf(entry.path)) : null
      if (extended) return setState(extended)
      if (e.ctrlKey || e.metaKey) {
        const selected = new Set(stateRef.current.selected)
        if (!selected.delete(entry.path)) selected.add(entry.path)
        return setState({ selected, anchor: entry.path, lead: entry.path, parentActive: false })
      }
      setState(only(entry))
    }
    const select = (entry: RemoteEntry): void => {
      setState(only(entry))
      scrollTo(`${prefix}-entry-${entry.name}`)
    }
    const selectParent = (): void => setState({ ...NONE, parentActive: true })

    const currentRow = (): number => {
      const { parentActive, lead, anchor } = stateRef.current
      if (parentActive) return 0
      const i = indexOf(lead ?? anchor)
      return i === -1 ? -1 : i + (rows.current.hasParent ? 1 : 0)
    }
    const moveTo = (row: number, extend: boolean): void => {
      if (row < 0) return
      if (rows.current.hasParent && row === 0) {
        selectParent()
        scrollTo(`${prefix}-parent-entry`)
        return
      }
      const index = row - (rows.current.hasParent ? 1 : 0)
      const entry = rows.current.entries[index]
      if (!entry) return
      setState((extend && range(index)) || only(entry))
      scrollTo(`${prefix}-entry-${entry.name}`)
    }

    const navigateByKey = (e: KeyboardEvent): boolean => {
      if (e.ctrlKey || e.metaKey || e.altKey) return false
      const { entries, hasParent } = rows.current
      const page = Math.max(1, Math.floor((listRef.current?.clientHeight ?? 260) / rowHeight) - 1)
      const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }
      const step = steps[e.key]
      if (step !== undefined) {
        moveTo(stepIndex(currentRow(), step, entries.length + (hasParent ? 1 : 0)), e.shiftKey)
        return true
      }
      // Type-ahead: letters jump to the first entry whose name starts with them
      if (e.key.length !== 1) return false
      const ta = typeAhead.current
      const now = Date.now()
      if (now - ta.at > 800) ta.text = ''
      if (e.key === ' ' && !ta.text) return false
      ta.text += e.key
      ta.at = now
      const offset = hasParent ? 1 : 0
      const i = typeAheadIndex(
        entries.map((x) => x.name),
        ta.text,
        Math.max(-1, currentRow() - offset)
      )
      if (i !== -1) moveTo(i + offset, false)
      return true
    }
    const selectAll = (): void => setState((s) => ({ ...s, selected: new Set(rows.current.entries.map((x) => x.path)), parentActive: false }))
    return { click, select, selectParent, selectAll, navigateByKey }
  }, [prefix, rowHeight])

  return useMemo(
    () => ({ selected: state.selected, parentActive: state.parentActive, listRef, setRows, clear, ...actions }),
    [state, setRows, clear, actions]
  )
}
