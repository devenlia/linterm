import type { FileTransferProvider, UserInteraction } from '@devolutions/iron-remote-desktop'
import type { ConnStatus, RdpResolution } from '@shared/types'
import { api } from './util'
import { t } from '@shared/i18n'
import { isBlocked } from '@/stores/policy'
import { rdpLogonError } from '@shared/rdpLogonError'
import { releaseSystemKeysOf, watchSystemKeys } from './rdpKeyboard'
import { isCtrlAltEnd } from '@shared/rdpShortcut'
import { watchFileClipboard, watchRemoteFiles, type FileLink } from './rdpFiles'
import { installClipboardBridge, syncBeforePaste, watchPasteClick } from './rdpClipboard'
import { logger } from './log'

const log = logger('rdp')

/**
 * RDP-Sitzungen (IronRDP, WebAssembly) – leben wie die Terminals außerhalb von React,
 * damit ein Tab in eine andere Gruppe gezogen werden kann, ohne neu zu verbinden.
 * Netzwerk: über LinTerms lokalen RDCleanPath-Proxy im Hintergrundprozess.
 */

interface RdpEntry {
  termId: string
  /** Bleibender Container; wird in den jeweiligen Tab eingehängt */
  host: HTMLDivElement
  viewer: HTMLElement | null
  ui: UserInteraction | null
  /** Zählt Verbindungsversuche; ältere Versuche brechen ab */
  generation: number
  resizeObserver: ResizeObserver | null
  resizeTimer: number
  dynamic: boolean
  /** File transfer over the clipboard, while connected with a shared clipboard */
  files: FileLink | null
  /** Stops offering the files copied on the remote computer */
  stopRemoteFiles: (() => void) | null
  /** Local clipboard text last offered to the remote computer before a paste */
  synced: { text: string | null }
}

const entries = new Map<string, RdpEntry>()

type IronRdp = typeof import('@devolutions/iron-remote-desktop-rdp')

/**
 * IronRDP (≈ 6 MB WebAssembly) erst laden, wenn die erste RDP-Session geöffnet wird –
 * so bleibt der App-Start schnell. Danach einmalig initialisieren.
 */
let wasmReady: Promise<IronRdp> | null = null
function ensureWasm(): Promise<IronRdp> {
  wasmReady ??= (async () => {
    // Before the first viewer starts monitoring the clipboard
    installClipboardBridge()
    await import('@devolutions/iron-remote-desktop') // registriert <iron-remote-desktop>
    const rdp = await import('@devolutions/iron-remote-desktop-rdp')
    await rdp.init('WARN')
    return rdp
  })().catch((err: unknown) => {
    wasmReady = null // bei Fehler beim nächsten Mal erneut versuchen
    throw err
  })
  return wasmReady
}
const lastProxyError = new Map<string, string>()

api.rdp.onError((connId, message) => lastProxyError.set(connId, message))

function entry(termId: string): RdpEntry {
  let e = entries.get(termId)
  if (!e) {
    const host = document.createElement('div')
    host.className = 'rdp-host'
    host.dataset.testid = 'rdp-host'
    watchSystemKeys(host)
    watchCtrlAltEnd(host, termId)
    const synced = { text: null as string | null }
    const beforePaste = (): Promise<void> | null => {
      const link = entries.get(termId)?.files
      return link ? syncBeforePaste(link, synced) : null
    }
    watchFileClipboard(host, () => entries.get(termId)?.files ?? null, () => beforePaste() ?? Promise.resolve())
    watchPasteClick(host, beforePaste)
    e = { termId, host, viewer: null, ui: null, generation: 0, resizeObserver: null, resizeTimer: 0, dynamic: true, files: null, stopRemoteFiles: null, synced }
    entries.set(termId, e)
  }
  return e
}

export function rdpAttach(termId: string, container: HTMLElement): void {
  const e = entry(termId)
  if (e.host.parentElement !== container) container.appendChild(e.host)
  e.resizeObserver?.disconnect()
  e.resizeObserver = new ResizeObserver(() => scheduleResize(e))
  e.resizeObserver.observe(container)
}

export function rdpDetach(termId: string, container: HTMLElement): void {
  const e = entries.get(termId)
  if (!e) return
  e.resizeObserver?.disconnect()
  e.resizeObserver = null
  if (e.host.parentElement === container) container.removeChild(e.host)
}

/** Größe des sichtbaren Bereichs (gerade Werte, Mindestgröße). */
function sizeOf(e: RdpEntry): { width: number; height: number } {
  const r = e.host.getBoundingClientRect()
  const width = Math.max(640, Math.floor(r.width / 2) * 2)
  const height = Math.max(480, Math.floor(r.height / 2) * 2)
  return { width, height }
}

function scheduleResize(e: RdpEntry): void {
  if (!e.dynamic || !e.ui) return
  window.clearTimeout(e.resizeTimer)
  e.resizeTimer = window.setTimeout(() => {
    const r = e.host.getBoundingClientRect()
    if (r.width < 50 || r.height < 50) return // unsichtbar
    const { width, height } = sizeOf(e)
    try {
      e.ui?.resize(width, height, window.devicePixelRatio)
    } catch {
      /* Sitzung beendet sich gerade */
    }
  }, 300)
}

export interface RdpCallbacks {
  status(status: ConnStatus, message?: string): void
  /** Anmeldung fehlgeschlagen (Passwort beim nächsten Mal neu abfragen) */
  authFailed(): void
}

/** Verbindung aufbauen; `retryAuth` = gespeichertes Passwort nicht verwenden. */
export async function rdpConnect(
  termId: string,
  connId: string,
  sessionId: string,
  opts: { retryAuth: boolean; clipboard: boolean; resolution: RdpResolution },
  cb: RdpCallbacks
): Promise<void> {
  const e = entry(termId)
  const gen = ++e.generation
  shutdownViewer(e)
  lastProxyError.delete(connId)
  cb.status('connecting')
  const startedAt = Date.now()
  let connectedAt = 0
  const stage = (name: string): void => log.debug('Connection stage', { connId, stage: name, durationMs: Date.now() - startedAt })

  const prep = await api.rdp.prepare(connId, sessionId, opts.retryAuth)
  if (gen !== e.generation) return
  if (!prep.ok) return cb.status('error', prep.error)
  stage('prepared')
  let iron: IronRdp
  try {
    iron = await ensureWasm()
  } catch (err) {
    log.error('The RDP component could not be loaded', { connId, error: err instanceof Error ? err.message : String(err) })
    return cb.status('error', t('The RDP component could not be loaded: {msg}', { msg: (err as Error).message ?? String(err) }))
  }
  if (gen !== e.generation) return

  // Viewer anlegen
  const viewer = document.createElement('iron-remote-desktop')
  viewer.setAttribute('scale', 'fit')
  viewer.setAttribute('flexcenter', 'true')
  viewer.setAttribute('verbose', 'false')
  ;(viewer as unknown as { module: unknown }).module = iron.Backend
  e.viewer = viewer
  e.host.appendChild(viewer)
  hideViewerBorder(viewer)

  try {
    const ui = await new Promise<UserInteraction>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error(t('The RDP viewer could not be started.'))), 15000)
      viewer.addEventListener(
        'ready',
        (ev) => {
          window.clearTimeout(timer)
          resolve((ev as CustomEvent<{ irgUserInteraction: UserInteraction }>).detail.irgUserInteraction)
        },
        { once: true }
      )
    })
    if (gen !== e.generation) return void ui.shutdown()
    stage('viewer')
    e.ui = ui
    e.dynamic = opts.resolution === 'dynamic' || opts.resolution === 'fullscreen'
    ui.setEnableClipboard(opts.clipboard)
    ui.setEnableAutoClipboard(opts.clipboard)
    // Files over the clipboard; IronRDP disposes the provider when the session ends
    const provider = opts.clipboard && !isBlocked('fileTransfer') ? new iron.RdpFileTransferProvider() : null
    // The provider's hooks are private in its type declaration but meant to be set by the viewer
    if (provider) ui.enableFileTransfer(provider as unknown as FileTransferProvider)
    const size = e.dynamic ? sizeOf(e) : parseResolution(opts.resolution)
    const p = prep.value
    let builder = ui
      .configBuilder()
      .withUsername(p.username)
      .withPassword(p.password)
      .withDestination(p.destination)
      .withProxyAddress(p.proxyAddress)
      .withAuthToken(p.token)
      .withDesktopSize(size)
    if (p.domain) builder = builder.withServerDomain(p.domain)
    // Without CredSSP, IronRDP offers TLS only and the server shows its own logon screen
    if (p.serverLogon) builder = builder.withExtension(iron.enableCredssp(false))
    if (e.dynamic) builder = builder.withExtension(iron.displayControl(true))
    const info = await ui.connect(builder.build())
    if (gen !== e.generation) return void ui.shutdown()
    connectedAt = Date.now()
    stage('ready')
    api.rdp.connected(connId)
    if (provider) {
      e.synced.text = null // a new session starts with the remote clipboard of the server
      e.files = { provider, ui }
      e.stopRemoteFiles = watchRemoteFiles(termId, provider)
    }
    ui.setVisibility(true)
    cb.status('ready')
    scheduleResize(e)
    const end = await info.run()
    if (gen !== e.generation) return
    const reason = end.reason()
    log.info('Remote desktop session ended', { connId, detail: reason.slice(0, 500), durationMs: Date.now() - connectedAt })
    cb.status('closed', describeEnd(reason))
  } catch (err) {
    if (gen !== e.generation) return
    const { message, auth } = describeError(err, lastProxyError.get(connId))
    log.warn(connectedAt ? 'Remote desktop session ended with an error' : 'Remote desktop connection failed', {
      connId,
      auth,
      error: message,
      detail: ironErrorDetail(err),
      durationMs: Date.now() - (connectedAt || startedAt)
    })
    if (auth) {
      api.rdp.authFailed(connId)
      cb.authFailed()
    }
    // The server cannot tell a wrong password from a wrong or expired token
    cb.status('error', auth && prep.value.twoFactor ? `${message} ${t('The two-factor token may also be incorrect or expired.')}` : message)
  } finally {
    if (gen === e.generation) shutdownViewer(e, false)
  }
}

/**
 * IronRDP draws a blue line around the desktop. It is meant to show that keyboard input goes to the
 * remote computer, but it is always visible. The viewer renders in a shadow root, which styles.css does not reach.
 */
function hideViewerBorder(viewer: HTMLElement): void {
  if (!viewer.shadowRoot) return
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('.capturing-inputs, canvas:focus-visible { outline: none !important; }')
  viewer.shadowRoot.adoptedStyleSheets.push(sheet)
}

function parseResolution(r: RdpResolution): { width: number; height: number } {
  const m = /^(\d+)x(\d+)$/.exec(r)
  return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 1280, height: 720 }
}

function shutdownViewer(e: RdpEntry, removeViewer = true): void {
  releaseSystemKeysOf(e.host)
  try {
    e.ui?.shutdown()
  } catch {
    /* schon beendet */
  }
  e.ui = null
  e.files = null
  e.stopRemoteFiles?.()
  e.stopRemoteFiles = null
  if (removeViewer) {
    e.viewer?.remove()
    e.viewer = null
  }
}

/** Sitzung beenden und aufräumen (Tab geschlossen). */
export function rdpDispose(termId: string): void {
  const e = entries.get(termId)
  if (!e) return
  e.generation++
  shutdownViewer(e)
  e.resizeObserver?.disconnect()
  window.clearTimeout(e.resizeTimer)
  e.host.remove()
  entries.delete(termId)
}

/**
 * Ctrl+Alt+End sends Ctrl+Alt+Del (see isCtrlAltEnd). Listens in the capture phase, before the
 * remote desktop sees the key, and also drops the matching key release.
 */
function watchCtrlAltEnd(host: HTMLElement, termId: string): void {
  let swallowUp: string | null = null
  host.addEventListener(
    'keydown',
    (e) => {
      if (!isCtrlAltEnd(e)) return
      e.preventDefault()
      e.stopPropagation()
      swallowUp = e.code
      if (!e.repeat) rdpCtrlAltDel(termId)
    },
    true
  )
  host.addEventListener(
    'keyup',
    (e) => {
      if (e.code !== swallowUp) return
      swallowUp = null
      e.preventDefault()
      e.stopPropagation()
    },
    true
  )
}

/** Strg+Alt+Entf an den entfernten Rechner senden. */
export function rdpCtrlAltDel(termId: string): void {
  entries.get(termId)?.ui?.ctrlAltDel()
}

/** The file transfer of a connected remote desktop that shares the clipboard */
export function rdpFiles(termId: string): FileLink | null {
  return entries.get(termId)?.files ?? null
}

export function rdpFocus(termId: string): void {
  entries.get(termId)?.viewer?.shadowRoot?.querySelector<HTMLElement>('canvas')?.focus()
}

function describeEnd(reason: string): string {
  if (!reason || /graceful|user|disconnect/i.test(reason)) return t('RDP session ended.')
  return t('RDP session ended: {reason}', { reason })
}

/** The error as IronRDP reports it, for the log: the message shown to the user leaves out most of it */
function ironErrorDetail(err: unknown): string {
  const e = err as { kind?: () => number; backtrace?: () => string; message?: string }
  const text = typeof e?.backtrace === 'function' ? e.backtrace() : (e?.message ?? String(err))
  return (typeof e?.kind === 'function' ? `kind ${e.kind()}: ` : '') + text.slice(0, 2000)
}

/** IronRDP-Fehler verständlich machen. */
function describeError(err: unknown, proxyMessage?: string): { message: string; auth: boolean } {
  const e = err as { kind?: () => number; backtrace?: () => string; message?: string }
  const kind = typeof e?.kind === 'function' ? e.kind() : -1
  const raw = typeof e?.backtrace === 'function' ? e.backtrace().split('\n')[0]! : (e?.message ?? String(err))
  // Login errors reported by the server (NTSTATUS), e.g. an expired password or a missing right
  const logon = rdpLogonError(raw)
  if (logon) return logon
  // Kinds: 0 General, 1 WrongPassword, 2 LogonFailure, 3 AccessDenied, 4 RDCleanPath, 5 ProxyConnect, 6 NegotiationFailure
  switch (kind) {
    case 1:
    case 2:
      return { message: t('Login failed. Check the username, domain and password.'), auth: true }
    case 3:
      return { message: t('Access denied. The user is not permitted to log in via Remote Desktop.'), auth: false }
    case 4:
    case 5:
      return { message: proxyMessage ?? t('Connection to the server failed.'), auth: false }
    case 6:
      return { message: proxyMessage ?? t('Security negotiation failed (TLS/NLA).'), auth: false }
  }
  if (proxyMessage) return { message: proxyMessage, auth: false }
  if (/not enough bytes|unexpected eof|connection (reset|closed)|websocket.*clos|broken pipe/i.test(raw)) {
    return { message: t('The connection to the server ended unexpectedly.'), auth: false }
  }
  // Interne Quelltext-Angaben („[… @ /pfad/datei.rs:123]“) entfernen
  const text = raw.replace(/\[[^\]]*@[^\]]*\]\s*/g, '').replace(/^custom error:\s*/i, '').trim()
  return { message: t('RDP error: {msg}', { msg: text || t('unknown') }), auth: false }
}

/*
 * Test mode: a stand-in for the file transfer of a connected session. The test servers cannot
 * complete an RDP connection, so e2e tests drive the clipboard files through this. Reading
 * dropped and pasted files uses IronRDP's own code.
 */
if (api.testMode) {
  const log: string[] = []
  ;(window as unknown as Record<string, unknown>).__lintermRdp = {
    log: () => [...log],
    fakeFiles: async (termId: string, remote: { name: string; path?: string; isDirectory?: boolean; content?: string }[]) => {
      const iron = await ensureWasm()
      const e = entries.get(termId)
      if (!e) throw new Error(`No remote desktop ${termId}`)
      const reader = new iron.RdpFileTransferProvider()
      const handlers = new Map<string, Set<(...args: unknown[]) => void>>()
      const emit = (event: string, ...args: unknown[]): void => handlers.get(event)?.forEach((h) => h(...args))
      const provider = {
        on: (event: string, h: (...args: unknown[]) => void) => void (handlers.get(event) ?? handlers.set(event, new Set()).get(event)!).add(h),
        off: (event: string, h: (...args: unknown[]) => void) => void handlers.get(event)?.delete(h),
        handleDrop: (ev: DragEvent) => reader.handleDrop(ev),
        isUploadInProgress: () => false,
        uploadFiles: (files: { name: string; path?: string }[]) => {
          log.push(`upload:${files.map((f) => (f.path ? `${f.path}\\${f.name}` : f.name)).join(',')}`)
          window.setTimeout(() => emit('format-list-response', true), 10)
          return { transferIds: [], completion: Promise.resolve() }
        },
        downloadFile: (_info: unknown, index: number) => ({
          transferId: index,
          completion: Promise.resolve(new Blob([remote[index]?.content ?? '']))
        })
      } as unknown as import('@devolutions/iron-remote-desktop-rdp').RdpFileTransferProvider
      const ui = {
        ctrlV: () => void log.push('ctrlV'),
        sendClipboardData: async () => {
          log.push(`offer:${(await api.clipboard.readRich()).text}`)
          window.setTimeout(() => emit('format-list-response', true), 10)
        }
      } as unknown as UserInteraction
      e.stopRemoteFiles?.()
      e.synced.text = null
      e.files = { provider, ui }
      e.stopRemoteFiles = watchRemoteFiles(termId, provider)
      emit(
        'files-available',
        remote.map(({ name, path, isDirectory, content }) => ({ name, path, isDirectory, size: content?.length ?? 0, lastModified: 0 }))
      )
    }
  }
}
