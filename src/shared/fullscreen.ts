/** Keys of a keyboard event that the full screen shortcut looks at */
export interface ShortcutKeys {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/**
 * The shortcut that turns full screen on and off: F11 on Windows and Linux,
 * Control+Command+F on macOS (the system default for full screen there).
 */
export function isFullScreenKey(e: ShortcutKeys, mac: boolean): boolean {
  if (mac) return e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey && e.code === 'KeyF'
  return e.key === 'F11' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
}

export function fullScreenShortcutLabel(mac: boolean): string {
  return mac ? '⌃⌘F' : 'F11'
}

/** What Escape does in the action manager, from the innermost state outwards */
export type EditorEscapeStep = 'drawer' | 'fullscreen' | 'close'

export function editorEscapeStep(state: { drawer: boolean; fullscreen: boolean }): EditorEscapeStep {
  if (state.fullscreen && state.drawer) return 'drawer'
  if (state.fullscreen) return 'fullscreen'
  return 'close'
}
