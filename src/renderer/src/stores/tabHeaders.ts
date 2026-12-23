import { create } from 'zustand'

/** Height of a header in pixels; `visible` gets smaller while it scrolls out of view */
export interface HeaderHeight {
  visible: number
  total: number
}

interface TabHeadersState {
  /** Terminals with a header above their output */
  heights: Record<string, HeaderHeight>
  /** How much of the session color runs from the tab into the content below it, 0 to 1 */
  flow: Record<string, number>
}

export const useTabHeaders = create<TabHeadersState>(() => ({ heights: {}, flow: {} }))

function without<T>(record: Record<string, T>, termId: string): Record<string, T> {
  const next = { ...record }
  delete next[termId]
  return next
}

/** null: no header (anymore) */
export function setHeaderHeight(termId: string, height: HeaderHeight | null): void {
  const { heights } = useTabHeaders.getState()
  const current = heights[termId]
  if (height === null) {
    if (current) useTabHeaders.setState({ heights: without(heights, termId) })
  } else if (current?.visible !== height.visible || current.total !== height.total) {
    useTabHeaders.setState({ heights: { ...heights, [termId]: height } })
  }
}

export function setTabFlow(termId: string, value: number): void {
  const { flow } = useTabHeaders.getState()
  if ((flow[termId] ?? 0) === value) return
  useTabHeaders.setState({ flow: value === 0 ? without(flow, termId) : { ...flow, [termId]: value } })
}
