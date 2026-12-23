import { create } from 'zustand'
import type { RemoteEntry } from '@shared/types'

/**
 * Dragging files between the two panes with pointer events instead of HTML5 drag and drop, which does not
 * work reliably on Wayland. Files from other programs still arrive as normal drop events.
 */

export type Side = 'local' | 'remote'

export interface DropTarget {
  /** Tab the target pane belongs to: files are only dragged within a tab */
  termId: string
  side: Side
  /** Folder below the pointer; null: the folder shown in the pane */
  folder: { path: string; name: string } | null
}

interface DragState {
  source: { termId: string; side: Side; items: RemoteEntry[] } | null
  target: DropTarget | null
  x: number
  y: number
}

export const useFileDrag = create<DragState>(() => ({ source: null, target: null, x: 0, y: 0 }))

function hitTest(termId: string, from: Side, x: number, y: number): DropTarget | null {
  const hit = document.elementFromPoint(x, y)
  const pane = hit?.closest<HTMLElement>('[data-file-pane]')
  if (!pane || pane.dataset.filePaneTerm !== termId || pane.dataset.filePane === from) return null
  const row = hit?.closest<HTMLElement>('[data-folder-path]')
  return {
    termId,
    side: from === 'local' ? 'remote' : 'local',
    folder: row ? { path: row.dataset.folderPath!, name: row.dataset.folderName ?? '' } : null
  }
}

/**
 * Follows the pointer from a mouse button pressed on a row. `items` is read when the drag starts;
 * `onClick` runs when the pointer did not move.
 */
export function startFileDrag(
  e: { clientX: number; clientY: number },
  source: { termId: string; side: Side },
  items: () => RemoteEntry[],
  onDrop: (items: RemoteEntry[], target: DropTarget) => void,
  onClick: () => void
): void {
  const start = { x: e.clientX, y: e.clientY }
  let dragged: RemoteEntry[] | null = null
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('keydown', key, true)
    document.body.style.cursor = ''
    useFileDrag.setState({ source: null, target: null })
  }
  const move = (ev: PointerEvent): void => {
    if (!dragged && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return
    dragged ??= items()
    const target = hitTest(source.termId, source.side, ev.clientX, ev.clientY)
    document.body.style.cursor = target ? 'copy' : 'grabbing'
    useFileDrag.setState({ source: { ...source, items: dragged }, target, x: ev.clientX, y: ev.clientY })
  }
  const up = (): void => {
    const { target } = useFileDrag.getState()
    stop()
    if (!dragged) onClick()
    else if (target) onDrop(dragged, target)
  }
  const key = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || !dragged) return
    ev.preventDefault()
    ev.stopPropagation()
    stop()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', stop)
  window.addEventListener('keydown', key, true)
}
