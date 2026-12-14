/**
 * Clipboard sharing with a remote desktop: pure helpers for the renderer (see
 * renderer/src/lib/rdpClipboard.ts).
 */

/** How long to wait, before a paste, for the remote computer to accept the local clipboard */
export const RDP_PASTE_SYNC_WAIT_MS = 1500

/** Clipboard text compared across platforms and clipboard APIs, which differ in line endings */
export function sameClipboardText(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a == null || b == null) return false
  return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n')
}

/**
 * Whether the local clipboard text has to be offered to the remote computer before a paste there.
 * Not when it is already there (`synced`), and not when it came from a remote computer (`fromRemote`):
 * offering it back would replace the remote clipboard, which may hold more formats than LinTerm
 * received (e.g. cells copied in a spreadsheet).
 */
export function needsSyncBeforePaste(local: string, synced: string | null, fromRemote: string | null): boolean {
  if (!local) return false
  return !sameClipboardText(local, synced) && !sameClipboardText(local, fromRemote)
}
