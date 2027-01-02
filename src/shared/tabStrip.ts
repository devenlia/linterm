/** Pure logic for the tab bar of a group: all tabs have the same width, and what happens when they do not fit. */

/** Width of a tab while there is enough space, in px */
export const TAB_MAX_WIDTH = 250
/** Tabs do not get narrower than this, so that their names stay readable */
export const TAB_MIN_WIDTH = 180
/** Space for the buttons that are shown when the tabs do not fit */
export const OVERFLOW_WIDTH = 60
/** Padding of the bar, line behind the pinned tabs and free area at the end */
const RESERVED = 53

/** How many tabs fit side by side into a bar of this width; always at least one */
export function fittingTabs(count: number, width: number): number {
  const room = width - RESERVED
  if (count * TAB_MIN_WIDTH <= room) return count
  return Math.max(1, Math.min(count, Math.floor((room - OVERFLOW_WIDTH) / TAB_MIN_WIDTH)))
}

/** The tabs shown in the bar, in their order. The active tab is always one of them, if necessary in the last place. */
export function visibleTabs(tabs: readonly string[], active: string, fitting: number): string[] {
  if (tabs.length <= fitting) return [...tabs]
  const first = tabs.slice(0, fitting)
  return first.includes(active) || !tabs.includes(active) ? first : [...first.slice(0, -1), active]
}

/**
 * Width of the tabs after one of them was closed with the mouse, until the mouse leaves the bar. The close button of
 * the next tab is then at the same place. Null: the tabs use the available space.
 */
export function widthAfterClose(current: number, held: number | null, count: number, closesLast: boolean): number | null {
  if (!closesLast) return current
  // The tabs before the last one grow, which moves the close button of the new last tab to the same place
  return held === null || count < 2 ? null : Math.min(TAB_MAX_WIDTH, (held * count) / (count - 1))
}

/** Space the last tab bar in the top bar needs: one tab, the button for a new tab and padding */
const TOP_BAR_MIN = TAB_MIN_WIDTH + 54

/** Whether the buttons of the top bar leave too little space for the tabs next to them, which start at `tabsLeft` */
export function collapsesButtons(barRight: number, buttonsWidth: number, tabsLeft: number): boolean {
  return barRight - buttonsWidth - tabsLeft < TOP_BAR_MIN
}

/**
 * Smallest width of the tabs in the top bar, where the buttons of the top bar and of the window take space as well:
 * less than usual when not even one whole tab would fit, so that its symbol and close button stay visible.
 */
export function topBarMinWidth(room: number, overflows: boolean): number {
  return Math.max(72, Math.min(TAB_MIN_WIDTH, Math.floor(room - 16 - (overflows ? OVERFLOW_WIDTH : 0))))
}
