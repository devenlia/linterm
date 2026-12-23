import type RFB from '@novnc/novnc'
import type { ConnStatus } from '@shared/types'
import { t } from '@shared/i18n'
import { logger } from './log'
import { api } from './util'

const log = logger('vnc')

/**
 * VNC sessions (noVNC). Like terminals, they live outside of React, so that a tab can be moved to another
 * group without connecting again. The main process signs in to the server and passes on the data.
 */

interface VncEntry {
  /** Stays the same; moved into the tab that shows it */
  host: HTMLDivElement
  rfb: RFB | null
  /** Counts the attempts; older ones stop */
  generation: number
  /** The server accepts input */
  connected: boolean
  clipboard: boolean
  /** Text last exchanged, so that it is not sent back and forth */
  lastText: string
}

const entries = new Map<string, VncEntry>()
/** Longer texts are not sent to the server */
const CLIPBOARD_MAX = 1024 * 1024

function entry(termId: string): VncEntry {
  let e = entries.get(termId)
  if (!e) {
    const host = document.createElement('div')
    // The picture has no focus ring, like an RDP session
    host.className = 'h-full w-full [&_canvas]:rounded-none [&_canvas]:shadow-none'
    host.dataset.testid = 'vnc-host'
    e = { host, rfb: null, generation: 0, connected: false, clipboard: false, lastText: '' }
    entries.set(termId, e)
    const current = e
    host.addEventListener('focusin', () => void offerClipboard(current))
  }
  return e
}

// Text copied in another program while the screen had the focus
window.addEventListener('focus', () => {
  for (const e of entries.values()) if (e.host.contains(document.activeElement)) void offerClipboard(e)
})

/** Passes the text on the clipboard to the server, which is where it is pasted */
async function offerClipboard(e: VncEntry): Promise<void> {
  const { rfb } = e
  // Text sent before the connection is ready would be lost
  if (!rfb || !e.connected || !e.clipboard || rfb.viewOnly) return
  const text = await api.clipboard.readText()
  if (e.rfb !== rfb || !text || text === e.lastText || text.length > CLIPBOARD_MAX) return
  e.lastText = text
  rfb.clipboardPasteFrom(text)
}

export function vncAttach(termId: string, container: HTMLElement): void {
  const { host } = entry(termId)
  if (host.parentElement !== container) container.appendChild(host)
}

export function vncDetach(termId: string, container: HTMLElement): void {
  const host = entries.get(termId)?.host
  if (host?.parentElement === container) container.removeChild(host)
}

export async function vncConnect(
  termId: string,
  connId: string,
  sessionId: string,
  opts: { viewOnly: boolean; clipboard: boolean },
  status: (status: ConnStatus, message?: string) => void
): Promise<void> {
  const e = entry(termId)
  const gen = ++e.generation
  shutdown(e)
  status('connecting')
  const res = await api.vnc.connect(connId, sessionId)
  if (gen !== e.generation) return
  if (!res.ok) return status('error', res.error)
  let Viewer: typeof RFB
  try {
    // Loaded with the first VNC session, so that the app starts quickly
    Viewer = (await import('@novnc/novnc')).default
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    log.error('The VNC component could not be loaded', { connId, error: msg })
    api.vnc.close(connId)
    if (gen === e.generation) status('error', t('The VNC component could not be loaded: {msg}', { msg }))
    return
  }
  if (gen !== e.generation) return
  const rfb = new Viewer(e.host, res.value.url, { shared: true })
  rfb.scaleViewport = true
  rfb.viewOnly = opts.viewOnly
  rfb.showDotCursor = !opts.viewOnly
  rfb.background = 'transparent'
  e.rfb = rfb
  e.clipboard = opts.clipboard
  e.lastText = ''
  let connected = false
  rfb.addEventListener('connect', () => {
    if (gen !== e.generation) return
    connected = e.connected = true
    status('ready')
    // The screen can have the focus already, for example after the login
    if (e.host.contains(document.activeElement)) void offerClipboard(e)
  })
  rfb.addEventListener('clipboard', (ev) => {
    const text = (ev as CustomEvent<{ text: string }>).detail.text
    if (gen !== e.generation || !e.clipboard || !text || text.length > CLIPBOARD_MAX) return
    e.lastText = text
    void api.clipboard.writeText(text)
  })
  rfb.addEventListener('disconnect', () => {
    if (gen !== e.generation) return
    e.rfb = null
    e.connected = false
    if (connected) status('closed', t('VNC session ended.'))
    else status('error', t('The connection to the server ended unexpectedly.'))
  })
}

function shutdown(e: VncEntry): void {
  const { rfb } = e
  e.rfb = null
  e.connected = false
  try {
    rfb?.disconnect()
  } catch {
    /* the connection is ending already */
  }
}

/** Tab closed */
export function vncDispose(termId: string): void {
  const e = entries.get(termId)
  if (!e) return
  e.generation++
  shutdown(e)
  e.host.remove()
  entries.delete(termId)
}

export function vncCtrlAltDel(termId: string): void {
  entries.get(termId)?.rfb?.sendCtrlAltDel()
}

export function vncFocus(termId: string): void {
  entries.get(termId)?.rfb?.focus()
}
