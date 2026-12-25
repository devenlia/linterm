import { isFullScreenKey } from '@shared/fullscreen'
import { provides } from './provides'
import { isMac, shortcutLabel } from './util'

export type ShortcutAction =
  | 'palette'
  | 'newSession'
  | 'localTerminal'
  | 'closeActive'
  | 'reopenTab'
  | 'splitRight'
  | 'splitDown'
  | 'search'
  | 'toggleSidebar'
  | 'toggleSftp'
  | 'sendPassword'
  | 'settings'
  | 'nextTab'
  | 'prevTab'
  | 'nextPane'
  | 'prevPane'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset'
  | 'fullscreen'
  | { tabIndex: number }

/**
 * Linux/Windows: Strg+Umschalt+Taste (kollidiert nicht mit Shell-Kürzeln wie Strg+W, Strg+K …).
 * macOS: ⌘+Taste.
 */
export function matchShortcut(e: KeyboardEvent): ShortcutAction | null {
  if (isFullScreenKey(e, isMac)) return 'fullscreen'
  // Tabs wechseln: Strg+Tab / Strg+Umschalt+Tab (überall)
  if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') return e.shiftKey ? 'prevTab' : 'nextTab'
  if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'PageDown') return 'nextTab'
  if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.key === 'PageUp') return 'prevTab'

  // Einstellungen: Strg+, bzw. ⌘,
  const settingsMod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (settingsMod && !e.altKey && !e.shiftKey && e.code === 'Comma') return 'settings'

  // Terminal font size: Ctrl/Cmd with +, - or 0 (by character, so it works on every keyboard layout)
  const zoomMod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (zoomMod && !e.altKey) {
    if (e.key === '+' || (e.key === '=' && !e.shiftKey) || e.code === 'NumpadAdd') return 'zoomIn'
    if ((e.key === '-' && !e.shiftKey) || e.code === 'NumpadSubtract') return 'zoomOut'
    if ((e.key === '0' && !e.shiftKey) || (e.code === 'Numpad0' && !e.shiftKey)) return 'zoomReset'
  }

  const mod = isMac ? e.metaKey && !e.ctrlKey && !e.altKey : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey
  if (!mod) return null

  if (isMac && e.shiftKey) {
    if (e.code === 'BracketRight') return 'nextTab'
    if (e.code === 'BracketLeft') return 'prevTab'
    if (e.code === 'KeyT') return 'reopenTab'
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
    case 'KeyZ':
      // On macOS this is undo in text fields; there the shortcut is ⌘⇧T
      return isMac ? null : 'reopenTab'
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
    case 'KeyS':
      return 'sendPassword'
    case 'BracketRight':
      return 'nextPane'
    case 'BracketLeft':
      return 'prevPane'
  }
  const digit = /^Digit([1-9])$/.exec(e.code)
  if (digit) return { tabIndex: Number(digit[1]) - 1 }
  return null
}

/** Label of a shortcut for the search. Where the window does not belong to the app, T with the same keys may not reach it. */
export const paletteShortcut = (): string => shortcutLabel(provides('ownWindow') ? 'T' : 'P')

/** Label of the shortcut that closes the tab; none where the same keys close the whole window */
export const closeTabShortcut = (): string | undefined => (provides('ownWindow') ? shortcutLabel('W') : undefined)

/** Label of the shortcut that opens a closed tab again */
export function reopenTabShortcut(): string {
  return isMac ? '⌘⇧T' : shortcutLabel('Z')
}

/** Text fields use Ctrl+Shift+Z to redo (the hidden text field of a terminal does not count) */
export function isRedoInTextField(action: ShortcutAction, e: KeyboardEvent): boolean {
  if (action !== 'reopenTab' || isMac || !(e.target instanceof HTMLElement)) return false
  if (e.target.classList.contains('xterm-helper-textarea')) return false
  return e.target.isContentEditable || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
}
