import type { UserInteraction } from '@devolutions/iron-remote-desktop'
import type { DroppedFile, FileInfo, RdpFileTransferProvider } from '@devolutions/iron-remote-desktop-rdp'
import { create } from 'zustand'
import { t } from '@shared/i18n'
import { isPasteShortcut } from '@shared/rdpShortcut'
import { RDP_SAVE_CHUNK_MAX, remoteFileParts, topLevelCount } from '@shared/rdpFiles'
import { toast } from '@/stores/toasts'
import { api } from './util'

/**
 * Files between this computer and a remote desktop, over the RDP clipboard (MS-RDPECLIP file
 * lists, provided by IronRDP's RdpFileTransferProvider). Only active while the session shares
 * the clipboard.
 *
 * Local to remote: Ctrl+V in the remote desktop first lets Chromium read the local clipboard
 * (a paste event carries the files copied in the file manager), offers those files to the remote
 * computer and sends Ctrl+V once the remote computer has accepted the file list. Without files
 * Ctrl+V is sent right away, as before. Files dropped onto the remote desktop are offered the
 * same way; they are then pasted on the remote computer with Ctrl+V.
 *
 * Remote to local: Electron cannot put a file list on the local clipboard, and it would mean
 * downloading every copy made on the remote computer. Instead, a bar offers to save the files
 * copied there into a local folder; nothing is downloaded before the user selects the folder.
 */

/** The file transfer of a connected remote desktop */
export interface FileLink {
  provider: RdpFileTransferProvider
  ui: UserInteraction
}

/** How long to wait for the paste event after Ctrl+V before sending Ctrl+V without it */
const PASTE_EVENT_WAIT_MS = 250
/** How long to wait for the remote computer to accept the file list */
const ACCEPT_WAIT_MS = 10_000

/**
 * `beforePaste` runs before Ctrl+V is sent for anything but files: it offers the local clipboard
 * text to the remote computer first (see syncBeforePaste).
 */
export function watchFileClipboard(host: HTMLElement, link: () => FileLink | null, beforePaste: () => Promise<void>): void {
  const pasteText = (): void => void beforePaste().then(() => link()?.ui.ctrlV())

  let swallowUp: string | null = null
  let pending = 0

  // Capture phase on the container: runs before IronRDP's own key handler (on window), which
  // would cancel the key's default action and with it the paste event.
  host.addEventListener(
    'keydown',
    (ev) => {
      const l = link()
      if (!l || !isPasteShortcut(ev)) return
      ev.stopPropagation()
      swallowUp = ev.code
      if (ev.repeat) return ev.preventDefault()
      window.clearTimeout(pending)
      // No paste event (e.g. the clipboard is empty): send Ctrl+V anyway
      pending = window.setTimeout(() => {
        pending = 0
        pasteText()
      }, PASTE_EVENT_WAIT_MS)
    },
    true
  )
  host.addEventListener(
    'keyup',
    (ev) => {
      if (ev.code !== swallowUp) return
      swallowUp = null
      ev.stopPropagation()
    },
    true
  )
  host.addEventListener(
    'paste',
    (ev) => {
      if (!pending) return
      window.clearTimeout(pending)
      pending = 0
      ev.preventDefault()
      const l = link()
      if (!l) return
      const data = ev.clipboardData
      if (!data || !hasFiles(data)) return pasteText()
      void offerFiles(l, data, true)
    },
    true
  )

  host.addEventListener('dragover', (ev) => {
    if (!link() || !ev.dataTransfer || !hasFiles(ev.dataTransfer)) return
    ev.preventDefault()
    ev.dataTransfer.dropEffect = 'copy'
  })
  host.addEventListener('drop', (ev) => {
    const l = link()
    if (!l || !ev.dataTransfer || !hasFiles(ev.dataTransfer)) return
    ev.preventDefault()
    void offerFiles(l, ev.dataTransfer, false)
  })
}

function hasFiles(data: DataTransfer): boolean {
  return Array.from(data.types).includes('Files')
}

/**
 * Offers local files to the remote computer. `paste`: send Ctrl+V once the remote computer has
 * accepted them; otherwise tell the user to paste them there.
 */
async function offerFiles(l: FileLink, data: DataTransfer, paste: boolean): Promise<void> {
  let files: DroppedFile[]
  try {
    // Reads the entries synchronously, before the event ends (the data is gone afterwards);
    // folders are listed recursively
    files = await l.provider.handleDrop({ preventDefault: () => undefined, dataTransfer: data } as unknown as DragEvent)
  } catch (err) {
    return void toast.error(t('The files could not be read.'), errorText(err))
  }
  if (files.length === 0) {
    if (paste) l.ui.ctrlV()
    return
  }
  const count = topLevelCount(files)
  let timer = 0
  const onResponse = (ok: boolean): void => {
    window.clearTimeout(timer)
    l.provider.off('format-list-response', onResponse)
    if (!ok) return void toast.error(t('The remote computer rejected the files. Verify that clipboard redirection is allowed on the remote computer.'))
    if (paste) l.ui.ctrlV()
    else
      toast.info(
        count === 1 ? t('1 item is ready on the remote computer.') : t('{count} items are ready on the remote computer.', { count }),
        t('To paste, press Ctrl+V in the target folder on the remote computer.')
      )
  }
  timer = window.setTimeout(() => l.provider.off('format-list-response', onResponse), ACCEPT_WAIT_MS)
  l.provider.on('format-list-response', onResponse)
  try {
    await l.provider.uploadFiles(files).completion
  } catch (err) {
    l.provider.off('format-list-response', onResponse)
    window.clearTimeout(timer)
    toast.error(t('The files could not be copied to the remote computer.'), errorText(err))
  }
}

/**
 * Offers generated files (e.g. a Windows action) in a new folder to the remote computer, to be pasted there
 * with Ctrl+V. Resolves with false and shows an error if the remote computer does not accept them.
 */
export async function offerGeneratedFiles(l: FileLink, folder: string, files: readonly { name: string; data: Uint8Array }[]): Promise<boolean> {
  const now = Date.now()
  const entries: DroppedFile[] = [
    { file: null, name: folder, size: 0, lastModified: now, isDirectory: true },
    ...files.map((f) => ({ file: new File([f.data.slice()], f.name, { lastModified: now }), name: f.name, size: f.data.length, lastModified: now, path: folder }))
  ]
  const accepted = new Promise<boolean>((resolve) => {
    const timer = window.setTimeout(() => done(false), ACCEPT_WAIT_MS)
    function done(ok: boolean): void {
      window.clearTimeout(timer)
      l.provider.off('format-list-response', done)
      resolve(ok)
    }
    l.provider.on('format-list-response', done)
  })
  try {
    await l.provider.uploadFiles(entries).completion
  } catch (err) {
    toast.error(t('The files could not be copied to the remote computer.'), errorText(err))
    return false
  }
  if (await accepted) return true
  toast.error(t('The remote computer rejected the files. Verify that clipboard redirection is allowed on the remote computer.'))
  return false
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/* ------------------------------------------------------------------ */
/* Remote to local                                                    */
/* ------------------------------------------------------------------ */

export interface RemoteFiles {
  files: FileInfo[]
  /** Top-level files and folders */
  count: number
  /** While saving: files done and in total */
  saving: { done: number; total: number } | null
}

/** Files on the clipboard of each remote desktop (by terminal id), offered for saving */
export const useRemoteFiles = create<{ byTerm: Record<string, RemoteFiles> }>(() => ({ byTerm: {} }))

function setRemote(termId: string, value: RemoteFiles | null): void {
  const byTerm = { ...useRemoteFiles.getState().byTerm }
  if (value) byTerm[termId] = value
  else delete byTerm[termId]
  useRemoteFiles.setState({ byTerm })
}

/** Offers files copied on the remote computer; returns a function that stops it */
export function watchRemoteFiles(termId: string, provider: RdpFileTransferProvider): () => void {
  const onFiles = (files: FileInfo[]): void => {
    if (useRemoteFiles.getState().byTerm[termId]?.saving) return // the current save keeps its list
    setRemote(termId, files.length > 0 ? { files, count: topLevelCount(files), saving: null } : null)
  }
  provider.on('files-available', onFiles)
  return () => {
    provider.off('files-available', onFiles)
    setRemote(termId, null)
  }
}

export function dismissRemoteFiles(termId: string): void {
  if (!useRemoteFiles.getState().byTerm[termId]?.saving) setRemote(termId, null)
}

/** Saves the files copied on the remote computer into a folder the user selects */
export async function saveRemoteFiles(termId: string, provider: RdpFileTransferProvider): Promise<void> {
  const offer = useRemoteFiles.getState().byTerm[termId]
  if (!offer || offer.saving) return
  const target = await api.rdp.saveBegin()
  if (!target) return
  const entries = offer.files.map((f, index) => ({ f, index, parts: remoteFileParts(f.name, f.path) }))
  const total = entries.filter((e) => !e.f.isDirectory).length
  let done = 0
  let failed = 0
  const progress = (): void => setRemote(termId, { ...offer, saving: { done, total } })
  progress()
  try {
    for (const { f, index, parts } of entries) {
      if (!parts) {
        failed++
        continue
      }
      const fileId = await api.rdp.saveCreate(target.id, parts, f.isDirectory === true)
      if (!fileId) continue
      let ok = false
      try {
        const blob = await provider.downloadFile(f, index).completion
        for (let pos = 0; pos < blob.size; pos += RDP_SAVE_CHUNK_MAX) {
          await api.rdp.saveWrite(fileId, new Uint8Array(await blob.slice(pos, pos + RDP_SAVE_CHUNK_MAX).arrayBuffer()))
        }
        ok = true
      } catch (err) {
        failed++
        // Remaining files fail the same way when the remote clipboard has changed
        if (failed === 1) toast.error(t('“{name}” could not be saved. The files may no longer be on the clipboard of the remote computer.', { name: f.name }), errorText(err))
      } finally {
        await api.rdp.saveClose(fileId, ok)
      }
      done++
      progress()
    }
  } catch (err) {
    failed++
    toast.error(t('The files could not be saved.'), errorText(err))
  } finally {
    await api.rdp.saveEnd(target.id)
    setRemote(termId, null)
  }
  if (failed === 0) {
    const title =
      offer.count === 1 ? t('1 item saved to {folder}.', { folder: target.folder }) : t('{count} items saved to {folder}.', { count: offer.count, folder: target.folder })
    toast.info(title, undefined, {
      label: t('Open folder'),
      run: () => void api.rdp.openFolder(target.id).catch((err: unknown) => toast.error(t('The folder could not be opened.'), errorText(err)))
    })
  } else if (failed < total) {
    toast.error(t('{failed} of {total} files could not be saved to {folder}.', { failed, total, folder: target.folder }))
  }
}
