import { describe, expect, it } from 'vitest'
import { editorEscapeStep, fullScreenShortcutLabel, isFullScreenKey, type ShortcutKeys } from '@shared/fullscreen'

const key = (k: Partial<ShortcutKeys>): ShortcutKeys => ({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...k })

describe('isFullScreenKey', () => {
  it('uses F11 without modifiers on Windows and Linux', () => {
    expect(isFullScreenKey(key({ key: 'F11', code: 'F11' }), false)).toBe(true)
    expect(isFullScreenKey(key({ key: 'F11', code: 'F11', ctrlKey: true }), false)).toBe(false)
    expect(isFullScreenKey(key({ key: 'F11', code: 'F11', shiftKey: true }), false)).toBe(false)
    expect(isFullScreenKey(key({ key: 'F11', code: 'F11', altKey: true }), false)).toBe(false)
    expect(isFullScreenKey(key({ key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true }), false)).toBe(false)
  })

  it('uses Control+Command+F on macOS, on every keyboard layout', () => {
    expect(isFullScreenKey(key({ key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true }), true)).toBe(true)
    // The physical key counts, not the character it types
    expect(isFullScreenKey(key({ key: 'ƒ', code: 'KeyF', ctrlKey: true, metaKey: true }), true)).toBe(true)
    expect(isFullScreenKey(key({ key: 'f', code: 'KeyF', metaKey: true }), true)).toBe(false)
    expect(isFullScreenKey(key({ key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(isFullScreenKey(key({ key: 'F11', code: 'F11' }), true)).toBe(false)
  })

  it('labels the shortcut per platform', () => {
    expect(fullScreenShortcutLabel(false)).toBe('F11')
    expect(fullScreenShortcutLabel(true)).toBe('⌃⌘F')
  })
})

describe('editorEscapeStep', () => {
  it('closes the parameter panel first, then full screen, then the dialog', () => {
    expect(editorEscapeStep({ fullscreen: true, drawer: true })).toBe('drawer')
    expect(editorEscapeStep({ fullscreen: true, drawer: false })).toBe('fullscreen')
    expect(editorEscapeStep({ fullscreen: false, drawer: false })).toBe('close')
    // The panel only exists in full screen
    expect(editorEscapeStep({ fullscreen: false, drawer: true })).toBe('close')
  })
})
