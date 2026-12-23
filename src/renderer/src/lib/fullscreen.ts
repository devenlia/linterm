import { create } from 'zustand'
import { fullScreenShortcutLabel } from '@shared/fullscreen'
import { focusActiveTerminal } from './focus'
import { api, isMac } from './util'

/**
 * Full screen for the sessions: the app window goes into full screen and the app hides its own
 * controls (sidebar, toolbar, status bar), so the terminals and remote desktops fill the screen.
 */
export const useFullscreen = create<{ on: boolean }>(() => ({ on: false }))

/** The window was put into full screen by this mode (and leaves it again when the mode ends) */
let ownWindowFullScreen = false

export const fullScreenShortcut = (): string => fullScreenShortcutLabel(isMac)

/**
 * The window changes one after the other: on macOS each change is animated for about a second, and a request
 * made meanwhile would be based on the state before the change.
 */
let windowChanges: Promise<void> = Promise.resolve()
/** The window is leaving full screen because this mode ended (not through the system) */
let leavingWindow = false

/** Brings the window in line with the mode as it is once the earlier changes are done. */
async function syncWindow(): Promise<void> {
  if (useFullscreen.getState().on) {
    // A window that is already in full screen (e.g. through the macOS window button) stays as it is
    if (ownWindowFullScreen || (await api.window.isFullScreen())) return
    ownWindowFullScreen = true
    // If the window manager refuses, the mode still hides the app's controls inside the window
    await api.window.setFullScreen(true)
    return
  }
  if (!ownWindowFullScreen) return
  ownWindowFullScreen = false
  leavingWindow = true
  try {
    await api.window.setFullScreen(false)
  } finally {
    leavingWindow = false
  }
}

/**
 * Resolves once the window has finished changing on macOS. HTML fullscreen (see rdpKeyboard.ts) must not be
 * entered or left meanwhile: Chromium then never completes the request.
 */
export function whenWindowSettled(): Promise<void> {
  return isMac ? windowChanges : Promise.resolve()
}

function queueSync(): Promise<void> {
  const next = windowChanges.then(syncWindow)
  // A failed request must not block the later ones; the caller still sees the error
  windowChanges = next.catch(() => undefined)
  return next
}

export async function enterFullscreen(): Promise<void> {
  if (useFullscreen.getState().on) return
  useFullscreen.setState({ on: true })
  // The toolbar button that started it is hidden now
  focusActiveTerminal()
  await queueSync()
}

export async function exitFullscreen(): Promise<void> {
  if (!useFullscreen.getState().on) return
  useFullscreen.setState({ on: false })
  // The bar with the button that ended it is gone
  focusActiveTerminal()
  await queueSync()
}

export function toggleFullscreen(): void {
  void (useFullscreen.getState().on ? exitFullscreen() : enterFullscreen())
}

// The window left full screen by other means (e.g. the window manager or the macOS window button): the mode ends too
api.window.onFullScreenChange((on) => {
  // The end of an exit requested by this mode says nothing about full screen started again meanwhile
  if (on || leavingWindow || !useFullscreen.getState().on) return
  ownWindowFullScreen = false
  useFullscreen.setState({ on: false })
})
