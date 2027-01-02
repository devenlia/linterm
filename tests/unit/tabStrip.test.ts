import { describe, expect, it } from 'vitest'
import { collapsesButtons, fittingTabs, TAB_MAX_WIDTH, TAB_MIN_WIDTH, topBarMinWidth, visibleTabs, widthAfterClose } from '@shared/tabStrip'

describe('fittingTabs', () => {
  it('returns all tabs while each has at least the minimum width', () => {
    expect(fittingTabs(3, 3 * TAB_MIN_WIDTH + 100)).toBe(3)
    expect(fittingTabs(0, 500)).toBe(0)
  })
  it('leaves space for the overflow buttons and shows at least one tab', () => {
    expect(fittingTabs(10, 1000)).toBe(4)
    expect(fittingTabs(3, 100)).toBe(1)
  })
})

describe('visibleTabs', () => {
  const tabs = ['a', 'b', 'c', 'd', 'e']
  it('shows the first tabs and always the active one', () => {
    expect(visibleTabs(tabs, 'a', 5)).toEqual(tabs)
    expect(visibleTabs(tabs, 'b', 3)).toEqual(['a', 'b', 'c'])
    expect(visibleTabs(tabs, 'e', 3)).toEqual(['a', 'b', 'e'])
    expect(visibleTabs(tabs, 'e', 1)).toEqual(['e'])
  })
})

describe('widthAfterClose', () => {
  it('keeps the width, so that the next close button is at the same place', () => {
    expect(widthAfterClose(200, null, 5, false)).toBe(200)
  })
  it('lets the tabs grow when the last one is closed', () => {
    expect(widthAfterClose(200, null, 5, true)).toBeNull()
    expect(widthAfterClose(200, 200, 5, true)).toBe(250)
    expect(widthAfterClose(240, 240, 3, true)).toBe(TAB_MAX_WIDTH)
  })
})

describe('collapsesButtons', () => {
  it('keeps the buttons while one tab and the button for a new tab fit next to them', () => {
    expect(collapsesButtons(1000, 300, 260)).toBe(false)
    expect(collapsesButtons(1000, 300, 466)).toBe(false)
    expect(collapsesButtons(1000, 300, 467)).toBe(true)
  })
})

describe('topBarMinWidth', () => {
  it('is smaller only when not even one whole tab fits', () => {
    expect(topBarMinWidth(400, true)).toBe(TAB_MIN_WIDTH)
    expect(topBarMinWidth(150, false)).toBe(134)
    expect(topBarMinWidth(150, true)).toBe(74)
    expect(topBarMinWidth(20, true)).toBe(72)
  })
})
