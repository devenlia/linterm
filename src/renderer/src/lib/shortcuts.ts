import { isMac } from './util'

export type ShortcutAction =
  | 'palette'
  | 'newSession'
  | 'localTerminal'
  | 'closeActive'
  | 'splitRight'
  | 'splitDown'
  | 'search'
  | 'toggleSidebar'
  | 'toggleSftp'
  | 'settings'
  | 'nextTab'
  | 'prevTab'
  | 'nextPane'
  | 'prevPane'
  | { tabIndex: number }

/**
 * Linux/Windows: Strg+Umschalt+Taste (kollidiert nicht mit Shell-Kürzeln wie Strg+W, Strg+K …).
 * macOS: ⌘+Taste.
 */
export function matchShortcut(e: KeyboardEvent): ShortcutAction | null {
  // Tabs wechseln: Strg+Tab / Strg+Umschalt+Tab (überall)
  if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') return e.shiftKey ? 'prevTab' : 'nextTab'
  if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'PageDown') return 'nextTab'
  if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'PageUp') return 'prevTab'

  // Einstellungen: Strg+, bzw. ⌘,
  const settingsMod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (settingsMod && !e.altKey && !e.shiftKey && e.code === 'Comma') return 'settings'

  const mod = isMac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey
  if (!mod) return null

  if (isMac && e.shiftKey) {
    if (e.code === 'BracketRight') return 'nextTab'
    if (e.code === 'BracketLeft') return 'prevTab'
    return null
  }

  switch (e.code) {
    case 'KeyP':
    case 'KeyT':
    case 'KeyK':
      return 'palette'
    case 'KeyN':
      return 'newSession'
    case 'KeyL':
      return 'localTerminal'
    case 'KeyW':
      return 'closeActive'
    case 'KeyD':
      return 'splitRight'
    case 'KeyE':
      return 'splitDown'
    case 'KeyF':
      return 'search'
    case 'KeyB':
      return 'toggleSidebar'
    case 'KeyO':
      return 'toggleSftp'
    case 'BracketRight':
      return 'nextPane'
    case 'BracketLeft':
      return 'prevPane'
  }
  const digit = /^Digit([1-9])$/.exec(e.code)
  if (digit) return { tabIndex: Number(digit[1]) - 1 }
  return null
}
