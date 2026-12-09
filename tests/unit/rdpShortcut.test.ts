import { describe, expect, it } from 'vitest'
import { isCtrlAltEnd, isPasteShortcut } from '@shared/rdpShortcut'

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

describe('isPasteShortcut', () => {
  const v = (k: string, mods: Parameters<typeof key>[1] = {}) => ({ ...key('KeyV', mods), key: k })

  it('matches Ctrl+V', () => {
    expect(isPasteShortcut(v('v', { ctrlKey: true }))).toBe(true)
    expect(isPasteShortcut(v('V', { ctrlKey: true }))).toBe(true)
  })

  it('ignores other combinations', () => {
    expect(isPasteShortcut(v('v'))).toBe(false)
    expect(isPasteShortcut(v('v', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isPasteShortcut(v('v', { ctrlKey: true, altKey: true }))).toBe(false)
    expect(isPasteShortcut(v('v', { metaKey: true }))).toBe(false)
    expect(isPasteShortcut(v('c', { ctrlKey: true }))).toBe(false)
  })
})
