import { describe, expect, it } from 'vitest'
import { isCtrlAltEnd } from '@shared/rdpShortcut'

const key = (code: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods
})

describe('isCtrlAltEnd', () => {
  it('matches Ctrl+Alt+End and Ctrl+Alt+Numpad End', () => {
    expect(isCtrlAltEnd(key('End', { ctrlKey: true, altKey: true }))).toBe(true)
    expect(isCtrlAltEnd(key('Numpad1', { ctrlKey: true, altKey: true }))).toBe(true)
  })

  it('ignores other combinations', () => {
    expect(isCtrlAltEnd(key('End'))).toBe(false)
    expect(isCtrlAltEnd(key('End', { ctrlKey: true }))).toBe(false)
    expect(isCtrlAltEnd(key('End', { ctrlKey: true, altKey: true, shiftKey: true }))).toBe(false)
    expect(isCtrlAltEnd(key('Delete', { ctrlKey: true, altKey: true }))).toBe(false)
  })
})
