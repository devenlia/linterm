/** Short movements that show where something comes from or goes to. All of them are skipped when the system asks for reduced motion. */

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const MOVE_MS = 170
const EXIT_MS = 120

export function motionAllowed(): boolean {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Moves an element from an offset to its place */
export function slideFrom(el: Element, x: number, y: number): void {
  el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: MOVE_MS, easing: EASE })
}

/** New contents of a list come in from the side: `from` 1 for the right, -1 for the left */
export function enterFrom(el: Element, from: 1 | -1): void {
  if (!motionAllowed()) return
  el.animate([{ opacity: 0, transform: `translateX(${from * 14}px)` }, { opacity: 1, transform: 'none' }], { duration: MOVE_MS, easing: EASE })
}

/** Sets a registered length property (see styles.css); `glide`: at the same pace as elements that move */
export function setLength(el: HTMLElement, property: string, px: number, glide: boolean): void {
  const value = `${px}px`
  const before = el.style.getPropertyValue(property)
  if (before === value) return
  el.style.transition = glide && before && motionAllowed() ? `${property} ${MOVE_MS}ms ${EASE}` : 'none'
  el.style.setProperty(property, value)
}

/** Changes the width of an element; the last frame stays until the animation is cancelled */
export function animateWidth(el: Element, from: number, to: number): Animation {
  return el.animate([{ width: `${from}px` }, { width: `${to}px` }], { duration: MOVE_MS, easing: EASE, fill: 'both' })
}

/* ------------------------------------------------------------------ */
/* Copies of removed elements                                          */
/* ------------------------------------------------------------------ */

/** Copy for the eye only: cannot be focused or found, and holds no passwords */
function inertCopy(node: HTMLElement): HTMLElement {
  const copy = node.cloneNode(true) as HTMLElement
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
    for (const attr of ['id', 'name', 'role', 'data-testid', 'autofocus']) el.removeAttribute(attr)
    if (el instanceof HTMLInputElement && el.type === 'password') el.value = ''
  }
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.style.pointerEvents = 'none'
  copy.style.animation = 'none'
  return copy
}

/**
 * Fades out a dialog and its backdrop. Dialogs are removed from the page at once when they close, so that the
 * focus returns without delay; copies of them fade out. Call it while the elements are still in the page.
 */
export function fadeOutDialog(content: HTMLElement, overlay: HTMLElement | null): void {
  if (!motionAllowed()) return
  const scrolled = [...content.querySelectorAll('*')].map((el) => el.scrollTop)
  const dialog = inertCopy(content)
  const backdrop = overlay && inertCopy(overlay)
  queueMicrotask(() => {
    // Still there: only the effects ran again (development mode)
    if (content.isConnected) return
    if (backdrop) {
      document.body.append(backdrop)
      fadeOut(backdrop)
    }
    document.body.append(dialog)
    dialog.querySelectorAll('*').forEach((el, i) => {
      if (scrolled[i]) el.scrollTop = scrolled[i]
    })
    fadeOut(dialog, 'scale(0.98)')
  })
}

function fadeOut(el: HTMLElement, transform = 'none'): void {
  const remove = (): void => el.remove()
  el.animate([{ opacity: 1 }, { opacity: 0, transform }], { duration: EXIT_MS, easing: 'ease-out', fill: 'forwards' }).finished.then(remove, remove)
}

/* ------------------------------------------------------------------ */
/* Session tree                                                        */
/* ------------------------------------------------------------------ */

const rowsIn = (tree: HTMLElement): HTMLElement[] => [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')]
const rowId = (row: HTMLElement): string => row.querySelector<HTMLElement>('[data-node-id]')?.dataset.nodeId ?? ''

/**
 * Opens or closes a folder softly: the rows below move to their new place, the contents fade in or out.
 * Call it before the change is rendered.
 */
export function animateFolder(tree: HTMLElement, opening: boolean): void {
  if (!motionAllowed()) return
  const list = rowsIn(tree)[0]?.parentElement
  if (!list) return
  const heightBefore = list.offsetHeight
  const before = new Map(rowsIn(tree).map((row) => [rowId(row), { top: row.getBoundingClientRect().top, offset: row.offsetTop, row }]))
  // Runs after the change was rendered and before it is painted
  requestAnimationFrame(() => {
    const change = Math.abs(list.offsetHeight - heightBefore)
    if (!change) return
    const now = rowsIn(tree)
    for (const row of now) {
      const old = before.get(rowId(row))
      if (old) {
        const moved = old.top - row.getBoundingClientRect().top
        if (moved) slideFrom(row, 0, moved)
      } else if (opening) {
        // Appears once the rows below have mostly made room
        row.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 0, offset: 0.25 }, { opacity: 1, transform: 'none' }], { duration: MOVE_MS, easing: 'ease-out' })
      } else {
        // Was below the visible part of the list
        slideFrom(row, 0, change)
      }
    }
    if (opening) return
    const left = new Set(now.map(rowId))
    const removed = [...before].filter(([id]) => !left.has(id)).map(([, old]) => old)
    if (removed.length === 0) return
    // The rows below cover the contents as they move up
    const cover = document.createElement('div')
    const top = Math.min(...removed.map((old) => old.offset))
    cover.inert = true
    cover.style.cssText = `position:absolute;left:0;top:${top}px;width:100%;overflow:hidden;pointer-events:none`
    for (const old of removed) {
      const copy = inertCopy(old.row)
      copy.style.top = `${old.offset - top}px`
      cover.append(copy)
    }
    list.append(cover)
    const remove = (): void => cover.remove()
    cover
      .animate([{ height: `${change}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: MOVE_MS, easing: EASE, fill: 'forwards' })
      .finished.then(remove, remove)
  })
}
