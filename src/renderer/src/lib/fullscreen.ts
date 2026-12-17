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

export async function enterFullscreen(): Promise<void> {
  if (useFullscreen.getState().on) return
  useFullscreen.setState({ on: true })
  // The toolbar button that started it is hidden now
  focusActiveTerminal()
  // A window that is already in full screen (e.g. through the macOS window button) stays as it is
  if (await api.window.isFullScreen()) return
  ownWindowFullScreen = true
  // If the window manager refuses, the mode still hides the app's controls inside the window
  await api.window.setFullScreen(true)
}

export async function exitFullscreen(): Promise<void> {
  if (!useFullscreen.getState().on) return
  useFullscreen.setState({ on: false })
  // The bar with the button that ended it is gone
  focusActiveTerminal()
  if (!ownWindowFullScreen) return
  ownWindowFullScreen = false
  await api.window.setFullScreen(false)
}

export function toggleFullscreen(): void {
  void (useFullscreen.getState().on ? exitFullscreen() : enterFullscreen())
}

// The window left full screen by other means (e.g. the window manager or the macOS window button): the mode ends too
api.window.onFullScreenChange((on) => {
  if (on || !useFullscreen.getState().on) return
  ownWindowFullScreen = false
  useFullscreen.setState({ on: false })
})
