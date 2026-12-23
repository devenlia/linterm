import { describe, expect, it } from 'vitest'
import { erasesHeader, HEADER_HEIGHT, headerRows } from '@shared/tabHeader'

describe('header of a tab', () => {
  it('reserves enough lines, and none in small terminals', () => {
    expect(headerRows(18, 40) * 18).toBeGreaterThanOrEqual(HEADER_HEIGHT)
    expect(headerRows(18, 10)).toBe(0)
    expect(headerRows(0, 40)).toBe(0)
  })

  it('is erased together with its lines', () => {
    const header = { line: 0, rows: 6 }
    // Prompt below the header: only the end of the screen is erased, e.g. by a shell that redraws its prompt
    expect(erasesHeader(0, header, { top: 0, cursor: 8 })).toBe(false)
    // "clear": cursor to the start, then erase to the end or the whole screen
    expect(erasesHeader(0, header, { top: 0, cursor: 0 })).toBe(true)
    expect(erasesHeader(1, header, { top: 0, cursor: 8 })).toBe(true)
    expect(erasesHeader(2, header, { top: 0, cursor: 8 })).toBe(true)
    // Scrolled out of the screen: only erasing the scrollback removes it
    expect(erasesHeader(2, header, { top: 50, cursor: 60 })).toBe(false)
    expect(erasesHeader(3, header, { top: 50, cursor: 60 })).toBe(true)
    expect(erasesHeader(3, header, { top: 0, cursor: 8 })).toBe(false)
  })
})
