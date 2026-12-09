/** Modifier and key state of a keyboard event (subset of KeyboardEvent, for tests) */
export interface KeyState {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

/**
 * Ctrl+Alt+End in a remote desktop sends Ctrl+Alt+Del to the remote computer, as in other RDP
 * clients: Ctrl+Alt+Del itself is always handled by the local system. Numpad End counts too.
 */
export function isCtrlAltEnd(e: KeyState): boolean {
  return e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && (e.code === 'End' || e.code === 'Numpad1')
}

/**
 * Ctrl+V in a remote desktop: LinTerm reads the local clipboard first, so that files copied on
 * this computer can be pasted on the remote computer, and then sends Ctrl+V itself.
 */
export function isPasteShortcut(e: KeyState & { key: string }): boolean {
  return e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'v' || e.key === 'V')
}
