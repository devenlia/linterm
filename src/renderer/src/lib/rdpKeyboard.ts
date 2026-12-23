import { useSettings } from "@/stores/settings";
import { whenWindowSettled } from "./fullscreen";

/**
 * Sends system keys (Windows key, Alt+Tab, Alt+F4, …) to the remote computer instead of the
 * local system while a remote desktop has the focus, like the "apply Windows key combinations
 * on the remote computer" option of other RDP clients.
 *
 * Chromium only grabs these keys through the Keyboard Lock API, and only while the page is in
 * HTML fullscreen. The main window sets `disableHtmlFullscreenWindowResize`, so putting the
 * document element into fullscreen changes nothing on screen; it only lets the lock take effect.
 * Chromium releases the keys by itself whenever the window loses the focus and grabs them again
 * when it returns. Per platform: Windows uses a low-level keyboard hook, X11 key grabs on the
 * window, Wayland the keyboard shortcuts inhibit protocol (if the compositor supports it).
 * macOS has no such hook in Chromium, so Cmd+Tab and similar shortcuts stay local there.
 */

interface KeyboardLock {
  lock(keyCodes?: string[]): Promise<void>;
  unlock(): void;
}

function keyboard(): KeyboardLock | undefined {
  return (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
}

/** The element whose focus holds the capture, while it is active */
let holder: HTMLElement | null = null;
/** The fullscreen state was entered by this module (and is left by it) */
let ownFullscreen = false;
/** This module is leaving fullscreen; a capture requested meanwhile enters it again afterwards */
let exiting = false;

function enabled(): boolean {
  return useSettings.getState().settings.rdpCaptureSystemKeys;
}

function capture(el: HTMLElement): void {
  if (!enabled()) return;
  holder = el;
  const kb = keyboard();
  if (!kb) return;
  // Locks all keys; the lock only takes effect in fullscreen
  kb.lock().catch(() => {
    // Lock refused (e.g. no permission): keys behave as before
  });
  // Being entered or left already: both check the holder again when they are done
  if (exiting || ownFullscreen || document.fullscreenElement) return;
  ownFullscreen = true;
  whenWindowSettled()
    .then(async () => {
      if (holder)
        await document.documentElement.requestFullscreen({
          navigationUI: "hide",
        });
      else ownFullscreen = false;
      // Released while the request was pending (e.g. the tab was closed right away)
      if (!holder) leaveFullscreen();
    })
    .catch(() => {
      // Not allowed without a user action: the next click into the remote desktop tries again
      ownFullscreen = false;
    });
}

function leaveFullscreen(): void {
  if (!ownFullscreen || exiting || !document.fullscreenElement) return;
  exiting = true;
  whenWindowSettled()
    .then(async () => {
      // The remote desktop has the focus again: the capture goes on
      if (holder) exiting = false;
      else await document.exitFullscreen();
    })
    .catch(() => {
      // Already left by other means; fullscreenchange has cleaned up
      exiting = false;
    });
}

export function releaseSystemKeys(): void {
  holder = null;
  keyboard()?.unlock();
  // A pending fullscreen request is left as soon as it completes (see capture)
  leaveFullscreen();
}

/** Captures the keys while the focus is inside `host` (the container of a remote desktop). */
export function watchSystemKeys(host: HTMLElement): void {
  host.addEventListener("focusin", () => capture(host));
  // A click into the remote desktop that already has the focus resumes a capture that was ended
  host.addEventListener("pointerdown", () => {
    if (holder !== host || !document.fullscreenElement) capture(host);
  });
  host.addEventListener("focusout", (e) => {
    const next = (e as FocusEvent).relatedTarget;
    if (holder === host && !(next instanceof Node && host.contains(next)))
      releaseSystemKeys();
  });
}

/** Releases the keys if this remote desktop holds them (tab closed or disconnected). */
export function releaseSystemKeysOf(host: HTMLElement): void {
  if (holder === host) releaseSystemKeys();
}

document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement || !ownFullscreen) return;
  ownFullscreen = false;
  if (exiting) {
    exiting = false;
    // Another remote desktop got the focus while fullscreen was being left
    if (holder) capture(holder);
    return;
  }
  // Fullscreen ended by other means (for example by holding Escape): the capture ends too
  holder = null;
  keyboard()?.unlock();
});

useSettings.subscribe((s, prev) => {
  if (prev.settings.rdpCaptureSystemKeys && !s.settings.rdpCaptureSystemKeys)
    releaseSystemKeys();
});
