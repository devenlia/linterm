import { describe, expect, it } from 'vitest'
import { fitToolbar } from '../../src/shared/toolbarFit'

describe('fitToolbar', () => {
  it('shows every button when there is room', () => {
    expect(fitToolbar(180, 6, 30)).toBe(6)
    expect(fitToolbar(500, 6, 30)).toBe(6)
  })

  it('keeps room for the "more" button when not all fit', () => {
    // 179 px: 5 slots fit, one of them goes to the "more" button
    expect(fitToolbar(179, 6, 30)).toBe(4)
    expect(fitToolbar(90, 6, 30)).toBe(2)
  })

  it('moves everything into the menu when the panel is very narrow', () => {
    expect(fitToolbar(30, 6, 30)).toBe(0)
    expect(fitToolbar(10, 6, 30)).toBe(0)
    expect(fitToolbar(-20, 6, 30)).toBe(0)
  })

  it('handles empty toolbars', () => {
    expect(fitToolbar(100, 0, 30)).toBe(0)
  })
})
