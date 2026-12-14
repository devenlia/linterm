import { needsSyncBeforePaste, RDP_PASTE_SYNC_WAIT_MS, sameClipboardText } from '@shared/rdpClipboard'
import type { FileLink } from './rdpFiles'
import { api } from './util'
import { logger } from './log'

const log = logger('rdp')

/**
 * Text and image clipboard sharing with remote desktops.
 *
 * IronRDP polls the local clipboard every 100 ms with `navigator.clipboard.read()` and offers
 * changes to the remote computer. On Windows that read fails again and again while the clipboard
 * owner renders its formats ("Clipboard data has changed") or when the focus changes during the
 * read, and then nothing reaches the remote computer. The bridge below answers IronRDP's reads of
 * text from the main process (Electron clipboard), which has neither problem. Clipboards without
 * text (images) still go through the browser.
 *
 * A paste on the remote computer right after the window got the focus (right-click in a console,
 * Ctrl+V) can also overtake the next poll, so the remote computer pastes its old content.
 * `syncBeforePaste` offers the local clipboard first and waits until the remote computer has
 * accepted it.
 */

interface FromRemote {
  text: string | null
  items: Record<string, Blob>
}

/** What IronRDP last wrote to the local clipboard (copied on a remote computer) */
let fromRemote: FromRemote | null = null
let installed = false

/** Text that a remote computer last put on the local clipboard */
export function remoteClipboardText(): string | null {
  return fromRemote?.text ?? null
}

export function installClipboardBridge(): void {
  const cb = navigator.clipboard as Clipboard | undefined
  if (installed || !cb) return
  installed = true
  const browserRead = cb.read.bind(cb)
  const browserWrite = cb.write.bind(cb)

  Object.defineProperty(cb, 'read', {
    configurable: true,
    value: async (): Promise<ClipboardItem[]> => {
      const { text, html } = await api.clipboard.readRich()
      if (!text) return browserRead()
      // The same items as written: IronRDP then sees no local change and does not offer the
      // content back to the remote computer
      if (fromRemote && sameClipboardText(text, fromRemote.text)) {
        return [new ClipboardItem(fromRemote.items)]
      }
      const items: Record<string, Blob> = { 'text/plain': new Blob([text], { type: 'text/plain' }) }
      if (html) items['text/html'] = new Blob([html], { type: 'text/html' })
      return [new ClipboardItem(items)]
    }
  })

  Object.defineProperty(cb, 'write', {
    configurable: true,
    value: async (data: ClipboardItem[]): Promise<void> => {
      const item = data[0]
      if (item) {
        const items: Record<string, Blob> = {}
        for (const type of item.types) items[type] = await item.getType(type)
        fromRemote = { text: items['text/plain'] ? await items['text/plain'].text() : null, items }
      }
      return browserWrite(data)
    }
  })
}

/**
 * Offers the local clipboard text to the remote computer if it has changed since the last paste,
 * and waits until the remote computer has accepted it. `synced` keeps the text last offered.
 */
export async function syncBeforePaste(link: FileLink, synced: { text: string | null }): Promise<void> {
  if (link.provider.isUploadInProgress()) return // files are being pasted
  let text: string
  try {
    text = (await api.clipboard.readRich()).text
  } catch (err) {
    log.warn('The clipboard could not be read before pasting', { error: err instanceof Error ? err.message : String(err) })
    return
  }
  if (!needsSyncBeforePaste(text, synced.text, remoteClipboardText())) return
  synced.text = text
  await new Promise<void>((resolve) => {
    const done = (): void => {
      window.clearTimeout(timer)
      link.provider.off('format-list-response', done)
      resolve()
    }
    const timer = window.setTimeout(done, RDP_PASTE_SYNC_WAIT_MS)
    link.provider.on('format-list-response', done)
    link.ui.sendClipboardData().catch((err: unknown) => {
      log.warn('The clipboard could not be offered to the remote computer', { error: err instanceof Error ? err.message : String(err) })
      done()
    })
  })
}

/**
 * Holds right-clicks (paste in a console) in the remote desktop until `sync` is done, then
 * passes them on. Mouse buttons pressed or released meanwhile follow in their order.
 */
export function watchPasteClick(host: HTMLElement, sync: () => Promise<void> | null): void {
  const replayed = new WeakSet<Event>()
  let held: { ev: MouseEvent; target: EventTarget }[] | null = null

  const hold = (ev: MouseEvent): void => {
    ev.stopPropagation()
    ev.preventDefault()
    held!.push({ ev, target: ev.composedPath()[0] ?? ev.target! })
  }
  host.addEventListener(
    'mousedown',
    (ev) => {
      if (replayed.has(ev)) return
      if (held) return hold(ev)
      if (ev.button !== 2) return
      const pending = sync()
      if (!pending) return
      held = []
      hold(ev)
      void pending.finally(() => {
        const list = held ?? []
        held = null
        for (const { ev: orig, target } of list) {
          // Copies the coordinates, buttons and modifier keys of the original event
          const copy = new MouseEvent(orig.type, orig)
          replayed.add(copy)
          target.dispatchEvent(copy)
        }
      })
    },
    true
  )
  host.addEventListener(
    'mouseup',
    (ev) => {
      if (held && !replayed.has(ev)) hold(ev)
    },
    true
  )
}
