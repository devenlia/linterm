import { Terminal, type IMarker } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import type { Settings } from '@shared/types'
import { terminalFontStack, WheelZoom, zoomFontSize } from '@shared/fonts'
import { isTerminalReport } from '@shared/broadcast'
import { RendererRecovery } from '@shared/rendererRecovery'
import { terminalMouseAction, type TerminalMouseAction } from '@shared/terminalMouse'
import { erasesHeader, headerRows } from '@shared/tabHeader'
import { useSettings } from '@/stores/settings'
import { setHeaderHeight } from '@/stores/tabHeaders'
import { resolveTerminalTheme } from './terminalThemes'
import { api, isMac } from './util'
import { logger } from './log'

const log = logger('terminal')

const isLinux = api.platform === 'linux'

/**
 * Terminal-Instanzen leben außerhalb von React. So bleiben Inhalt und Verlauf
 * erhalten, wenn Bereiche geteilt, verschoben oder Tabs gewechselt werden.
 */

export type PaneState = 'idle' | 'live' | 'dead'

export interface TermEntry {
  paneId: string
  tabId: string
  term: Terminal
  fit: FitAddon
  search: SearchAddon
  el: HTMLDivElement
  opened: boolean
  state: PaneState
  webgl: WebglAddon | null
  recovery: RendererRecovery
  resizeObserver: ResizeObserver | null
  fitFrame: number
  /** Output before this time does not count as activity */
  quietUntil: number
  /** A shell has run in this terminal; its output is kept when it connects again */
  used: boolean
  /** Blank lines at the start that the header of the tab covers */
  header: { marker: IMarker; rows: number } | null
}

/** Output that follows a start or a new size within this time is a redraw, not news */
const QUIET_MS = 1500

const entries = new Map<string, TermEntry>()

type Handler = (paneId: string) => void
let reviveHandler: Handler = () => undefined
let closeDeadHandler: Handler = () => undefined
let cancelHandler: Handler = () => undefined
let focusHandler: Handler = () => undefined
let activityHandler: Handler = () => undefined
let inputTargets: (paneId: string) => readonly string[] = (paneId) => [paneId]
let shortcutFilter: (e: KeyboardEvent) => boolean = () => false

/** Wird aufgerufen, wenn in einem beendeten Bereich Enter gedrückt wird. */
export function onRevive(fn: Handler): void {
  reviveHandler = fn
}
/** Wird aufgerufen, wenn in einem beendeten/getrennten Terminal Esc gedrückt wird. */
export function onCloseDead(fn: Handler): void {
  closeDeadHandler = fn
}
/** Called when Esc is pressed in a terminal that is not connected yet */
export function onCancelConnecting(fn: Handler): void {
  cancelHandler = fn
}
/** Wird aufgerufen, wenn ein Terminal den Fokus bekommt. */
export function onTerminalFocus(fn: Handler): void {
  focusHandler = fn
}
/** Called for output of a terminal, except right after it started or changed its size (then shells redraw their prompt). */
export function onTerminalActivity(fn: Handler): void {
  activityHandler = fn
}
/** Sets the terminals that receive input typed or pasted in a terminal (default: only the terminal itself) */
export function setInputTargets(fn: (paneId: string) => readonly string[]): void {
  inputTargets = fn
}
/** Gibt true zurück, wenn die Taste ein App-Kürzel ist (geht dann nicht ans Terminal). */
export function setShortcutFilter(fn: (e: KeyboardEvent) => boolean): void {
  shortcutFilter = fn
}

/** Changes the font size of all terminals: 1 larger, -1 smaller, 0 back to the default size. */
export function zoomTerminals(step: -1 | 0 | 1): void {
  const s = useSettings.getState()
  const fontSize = zoomFontSize(s.settings.fontSize, step)
  if (fontSize !== s.settings.fontSize) s.update({ fontSize })
}

function optionsFrom(settings: Settings, dark: boolean): Terminal['options'] {
  return {
    fontFamily: terminalFontStack(settings.fontFamily),
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight,
    letterSpacing: settings.letterSpacing,
    minimumContrastRatio: settings.minimumContrastRatio,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
    scrollback: settings.scrollback,
    theme: resolveTerminalTheme(settings.terminalTheme, dark)
  }
}

export function createPane(paneId: string, tabId: string): TermEntry {
  const existing = entries.get(paneId)
  if (existing) return existing
  const { settings, dark } = useSettings.getState()
  const term = new Terminal({
    ...optionsFrom(settings, dark),
    allowProposedApi: true,
    lineHeight: 1.15,
    macOptionIsMeta: isMac,
    // Option+drag selects text in programs that use the mouse (Shift on Linux and Windows)
    macOptionClickForcesSelection: true,
    rightClickSelectsWord: false,
    drawBoldTextInBrightColors: true,
    minimumContrastRatio: 1,
    cursorInactiveStyle: 'outline',
    fontWeightBold: 'bold'
  })
  const fit = new FitAddon()
  const search = new SearchAddon()
  term.loadAddon(fit)
  term.loadAddon(search)
  term.loadAddon(new Unicode11Addon())
  term.unicode.activeVersion = '11'
  term.loadAddon(
    new WebLinksAddon((event, uri) => {
      // Links nur mit Strg/⌘ öffnen – verhindert versehentliche Klicks.
      if (event.ctrlKey || event.metaKey) void api.app.openExternal(uri)
    })
  )

  const el = document.createElement('div')
  el.className = 'terminal-host'

  const entry: TermEntry = {
    paneId,
    tabId,
    term,
    fit,
    search,
    el,
    opened: false,
    state: 'idle',
    webgl: null,
    recovery: new RendererRecovery(),
    resizeObserver: null,
    fitFrame: 0,
    quietUntil: 0,
    used: false,
    header: null
  }
  entries.set(paneId, entry)

  watchHeader(entry)

  term.onData((data) => {
    if (entry.state === 'live') {
      const targets = isTerminalReport(data) ? [paneId] : inputTargets(paneId)
      for (const id of targets) if (entries.get(id)?.state === 'live') api.ssh.write(id, data)
    } else if (entry.state === 'dead' && data === '\x1b') closeDeadHandler(paneId)
    else if (entry.state === 'idle' && data === '\x1b') cancelHandler(paneId)
    else if (entry.state === 'dead' && data.includes('\r')) reviveHandler(paneId)
  })
  term.onBinary((data) => {
    if (entry.state === 'live') api.ssh.write(paneId, data)
  })
  term.onResize(({ cols, rows }) => {
    entry.quietUntil = Date.now() + QUIET_MS
    if (entry.state === 'live') api.ssh.resize(paneId, cols, rows)
  })
  term.onSelectionChange(() => {
    if (!term.hasSelection()) return
    const text = term.getSelection()
    if (!text) return
    // Linux: Markiertes steht wie in jedem Terminal für die mittlere Maustaste bereit
    if (isLinux) void api.clipboard.writeText(text, 'selection')
    if (useSettings.getState().settings.copyOnSelect) void api.clipboard.writeText(text)
  })

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return !shortcutFilter(e)
    // Kopieren / Einfügen
    const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.altKey
    if (mod && e.code === 'KeyC') {
      if (term.hasSelection()) void api.clipboard.writeText(term.getSelection())
      return false
    }
    if (mod && e.code === 'KeyV') {
      void paste(entry)
      e.preventDefault()
      return false
    }
    if (!isMac && e.shiftKey && e.key === 'Insert') {
      void paste(entry)
      e.preventDefault()
      return false
    }
    return !shortcutFilter(e)
  })

  // Ctrl+mouse wheel (and pinch on touchpads, which arrives the same way) changes the font size
  const wheelZoom = new WheelZoom()
  el.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      const step = wheelZoom.step(e.deltaY)
      if (step !== 0) zoomTerminals(step)
    },
    { passive: false, capture: true }
  )

  el.addEventListener('contextmenu', (e) => {
    const { copyOnSelect, rightClickAction } = useSettings.getState().settings
    // 'menu': das Kontextmenü (in TerminalPane) übernimmt
    if (rightClickAction === 'menu') return
    e.preventDefault()
    e.stopPropagation()
    if (term.hasSelection() && !copyOnSelect) {
      void api.clipboard.writeText(term.getSelection())
      term.clearSelection()
    } else {
      void paste(entry)
    }
  })

  // Middle and right button: LinTerm pastes or opens its menu instead of reporting the click
  // to a program that uses the mouse (vim, tmux, htop …). Capture phase, so xterm.js does not
  // see the click; the action decided on mousedown also applies to the matching mouseup.
  const intercepted = new Map<number, TerminalMouseAction>()
  el.addEventListener(
    'mousedown',
    (e) => {
      const action = terminalMouseAction(e.button, {
        programUsesMouse: term.modes.mouseTrackingMode !== 'none',
        middleClickPaste: useSettings.getState().settings.middleClickPaste
      })
      if (action !== 'paste' && action !== 'menu') return
      intercepted.set(e.button, action)
      e.preventDefault() // no autoscroll, focus stays in the terminal
      e.stopPropagation()
      term.focus()
    },
    true
  )
  el.addEventListener(
    'mouseup',
    (e) => {
      const action = intercepted.get(e.button)
      if (!action) return
      intercepted.delete(e.button)
      e.preventDefault()
      e.stopPropagation()
      if (action === 'paste') void paste(entry, 'selection')
    },
    true
  )
  el.addEventListener('focusin', () => focusHandler(paneId))

  return entry
}

async function paste(entry: TermEntry, kind: 'clipboard' | 'selection' = 'clipboard'): Promise<void> {
  let text = await api.clipboard.readText(kind)
  // Leere primäre Auswahl → normale Zwischenablage
  if (!text && kind === 'selection') text = await api.clipboard.readText()
  if (text && entry.state === 'live') entry.term.paste(text)
}

/* Aktionen für das Kontextmenü im Terminal */
export const terminalActions = {
  hasSelection: (paneId: string): boolean => !!entries.get(paneId)?.term.hasSelection(),
  copy(paneId: string): void {
    const term = entries.get(paneId)?.term
    if (term?.hasSelection()) void api.clipboard.writeText(term.getSelection())
  },
  paste(paneId: string): void {
    const entry = entries.get(paneId)
    if (entry) void paste(entry)
  },
  selectAll(paneId: string): void {
    entries.get(paneId)?.term.selectAll()
  },
  clear(paneId: string): void {
    entries.get(paneId)?.term.clear()
  },
  canPaste: (paneId: string): boolean => entries.get(paneId)?.state === 'live'
}

export function getEntry(paneId: string): TermEntry | undefined {
  return entries.get(paneId)
}

/** Hängt das Terminal in einen Container (beim ersten Mal wird es geöffnet). */
export function attach(paneId: string, container: HTMLElement): void {
  const entry = entries.get(paneId)
  if (!entry) return
  if (entry.el.parentElement !== container) container.appendChild(entry.el)
  if (!entry.opened) {
    entry.term.open(entry.el)
    entry.opened = true
    loadWebgl(entry)
  }
  entry.resizeObserver?.disconnect()
  entry.resizeObserver = new ResizeObserver(() => scheduleFit(entry))
  entry.resizeObserver.observe(container)
  scheduleFit(entry)
}

export function detach(paneId: string, container: HTMLElement): void {
  const entry = entries.get(paneId)
  if (!entry) return
  entry.resizeObserver?.disconnect()
  entry.resizeObserver = null
  if (entry.el.parentElement === container) container.removeChild(entry.el)
}

/** Delay before the GPU renderer is created again after its context was lost */
const WEBGL_RETRY_MS = 1000
/** Number of times the glyph textures were rebuilt; read by the end-to-end tests */
let rendererRefreshes = 0

function loadWebgl(entry: TermEntry): void {
  try {
    const webgl = new WebglAddon()
    webgl.onContextLoss(() => {
      // The GPU context is gone (sleep, GPU process restart, too many contexts). Fall back to
      // the DOM renderer now and try the GPU renderer again unless it keeps failing.
      log.warn('The GPU context of a terminal was lost', { paneId: entry.paneId })
      webgl.dispose()
      if (entry.webgl === webgl) entry.webgl = null
      entry.term.refresh(0, entry.term.rows - 1)
      if (!entry.recovery.lost(Date.now())) return
      setTimeout(() => {
        if (entries.get(entry.paneId) === entry && !entry.webgl) loadWebgl(entry)
      }, WEBGL_RETRY_MS)
    })
    entry.term.loadAddon(webgl)
    entry.webgl = webgl
  } catch {
    // WebGL not available: xterm keeps using its DOM renderer
    entry.webgl = null
  }
}

/**
 * Rebuilds the glyph textures and redraws all terminals. After sleep or while the window was
 * hidden, the GPU may have dropped or corrupted the textures without reporting a context loss,
 * which shows up as wrong characters until the lines are drawn again.
 */
function refreshRenderers(): void {
  rendererRefreshes++
  for (const entry of entries.values()) {
    if (!entry.opened) continue
    entry.webgl?.clearTextureAtlas()
    entry.term.refresh(0, entry.term.rows - 1)
  }
}

let fitHolds = 0

/** Keeps the size of the terminals while the space around them moves, and fits them once at the end */
export function holdFit(): () => void {
  fitHolds++
  let held = true
  return () => {
    if (!held) return
    held = false
    if (--fitHolds === 0) for (const entry of entries.values()) if (entry.resizeObserver) scheduleFit(entry)
  }
}

function scheduleFit(entry: TermEntry): void {
  if (fitHolds) return
  cancelAnimationFrame(entry.fitFrame)
  entry.fitFrame = requestAnimationFrame(() => fitNow(entry))
}

function fitNow(entry: TermEntry): void {
  if (!entry.opened || !entry.el.isConnected) return
  const { clientWidth, clientHeight } = entry.el
  if (clientWidth < 20 || clientHeight < 20) return // unsichtbar
  try {
    const dims = entry.fit.proposeDimensions()
    if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows)) return
    const cols = Math.max(2, dims.cols)
    const rows = Math.max(1, dims.rows)
    if (cols !== entry.term.cols || rows !== entry.term.rows) entry.term.resize(cols, rows)
  } catch {
    /* Terminal noch nicht bereit */
  }
}

export function focusPane(paneId: string): void {
  const entry = entries.get(paneId)
  if (entry?.opened) entry.term.focus()
}

export function setPaneState(paneId: string, state: PaneState): void {
  const entry = entries.get(paneId)
  if (!entry) return
  entry.state = state
  if (state === 'live') {
    entry.used = true
    entry.quietUntil = Date.now() + QUIET_MS
    api.ssh.resize(paneId, entry.term.cols, entry.term.rows)
  }
}

/* ------------------------------------------------------------------ */
/* Header of the tab                                                   */
/* ------------------------------------------------------------------ */

const cellHeight = (entry: TermEntry): number => (entry.el.querySelector<HTMLElement>('.xterm-screen')?.clientHeight ?? 0) / entry.term.rows

/**
 * Replaces the messages of the connection attempt with blank lines for the header of the tab. The header belongs to
 * these lines: it scrolls with them and disappears when they are erased. Not in terminals that were used before.
 * Call it before the shell is opened, so that its output follows below.
 */
export function showHeader(paneId: string): Promise<void> {
  const entry = entries.get(paneId)
  if (!entry?.opened || entry.used) return Promise.resolve()
  const rows = headerRows(cellHeight(entry), entry.term.rows)
  if (rows === 0) return Promise.resolve()
  return new Promise((resolve) => {
    entry.term.write(`\x1b[H\x1b[2J\x1b[3J${'\r\n'.repeat(rows)}`, () => {
      if (entries.get(paneId) === entry) {
        entry.header = { marker: entry.term.registerMarker(-rows), rows }
        placeHeader(entry)
      }
      resolve()
    })
  })
}

/** Removes the messages of earlier connection attempts from a terminal that was not used yet */
export function clearUnused(paneId: string): void {
  const entry = entries.get(paneId)
  if (entry && !entry.used) entry.term.write('\x1b[H\x1b[2J\x1b[3J')
}

function dropHeader(entry: TermEntry): void {
  entry.header?.marker.dispose()
  entry.header = null
  setHeaderHeight(entry.paneId, null)
}

/** Moves the header with its lines */
function placeHeader(entry: TermEntry): void {
  const { header, term } = entry
  if (!header) return
  // The lines left the scrollback or were removed
  if (header.marker.isDisposed) return dropHeader(entry)
  // Programs that use the whole screen have a buffer of their own
  const hidden = term.buffer.active.type === 'alternate'
  const end = header.marker.line + header.rows - term.buffer.active.viewportY
  const height = (rows: number): number => Math.round((entry.el.querySelector<HTMLElement>('.xterm')?.offsetTop ?? 0) + rows * cellHeight(entry))
  setHeaderHeight(entry.paneId, { visible: end > 0 && !hidden ? height(end) : 0, total: height(header.rows) })
}

function watchHeader(entry: TermEntry): void {
  const { term } = entry
  term.onRender(() => placeHeader(entry))
  term.buffer.onBufferChange(() => placeHeader(entry))
  term.parser.registerCsiHandler({ final: 'J' }, (params) => {
    const { header } = entry
    const buffer = term.buffer.active
    if (header && buffer.type === 'normal') {
      const screen = { top: buffer.baseY, cursor: buffer.baseY + buffer.cursorY }
      if (erasesHeader(Number(params[0] ?? 0), { line: header.marker.line, rows: header.rows }, screen)) dropHeader(entry)
    }
    return false
  })
  term.parser.registerEscHandler({ final: 'c' }, () => {
    dropHeader(entry)
    return false
  })
  // Programs may also write to these lines without erasing them first
  term.onWriteParsed(() => {
    const { header } = entry
    const buffer = term.buffer.normal
    if (!header || header.marker.isDisposed) return
    for (let i = 0; i < header.rows; i++) {
      if (buffer.getLine(header.marker.line + i)?.translateToString(true)) return dropHeader(entry)
    }
  })
}

const DIM = '\x1b[2m'
const RESET = '\x1b[0m'
const RED = '\x1b[31m'
const GREEN = '\x1b[32m'
const BLUE = '\x1b[34m'

export function writeStatus(paneId: string, kind: 'info' | 'error' | 'ok', text: string, hint?: string): void {
  const entry = entries.get(paneId)
  if (!entry) return
  const color = kind === 'error' ? RED : kind === 'ok' ? GREEN : BLUE
  const atLineStart = entry.term.buffer.active.cursorX === 0
  let out = atLineStart ? '' : '\r\n'
  out += `${color}●${RESET} ${text.replace(/\n/g, '\r\n  ')}\r\n`
  if (hint) out += `${DIM}  ${hint}${RESET}\r\n`
  entry.term.write(out)
}

/** Kleiner, gedimmter Fortschrittsschritt beim Verbinden. */
export function writeStep(paneId: string, text: string, warn = false): void {
  const entry = entries.get(paneId)
  if (!entry || entry.state === 'live') return
  entry.term.write(`${DIM}  ${warn ? '\x1b[33m!' : '→'} ${text}${RESET}\r\n`)
}

export function disposePane(paneId: string): void {
  const entry = entries.get(paneId)
  if (!entry) return
  entries.delete(paneId)
  dropHeader(entry)
  cancelAnimationFrame(entry.fitFrame)
  entry.resizeObserver?.disconnect()
  entry.el.remove()
  try {
    entry.term.dispose()
  } catch {
    /* egal */
  }
}

/* Testmodus: Terminalinhalt für automatische Tests lesbar machen */
if (api.testMode) {
  ;(window as unknown as Record<string, unknown>).__linterm = {
    renderer: (paneId: string) => {
      const e = entries.get(paneId)
      return !e?.opened ? 'none' : e.webgl ? 'webgl' : 'dom'
    },
    rendererRefreshes: () => rendererRefreshes,
    panes: () => [...entries.values()].map((e) => ({ paneId: e.paneId, tabId: e.tabId, state: e.state })),
    text: (paneId: string) => {
      const e = entries.get(paneId)
      if (!e) return ''
      const buf = e.term.buffer.active
      // Umgebrochene Zeilen wieder zusammensetzen (so wie man sie liest)
      const lines: string[] = []
      for (let i = 0; i < buf.length; i++) {
        const line = buf.getLine(i)
        const text = line?.translateToString(true) ?? ''
        if (line?.isWrapped && lines.length > 0) lines[lines.length - 1] += text
        else lines.push(text)
      }
      return lines.join('\n')
    }
  }
}

api.app.onResumed(refreshRenderers)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshRenderers()
})

/* Eingehende Daten verteilen */
api.ssh.onData((paneId, data) => {
  const entry = entries.get(paneId)
  if (!entry) return
  entry.term.write(data)
  if (entry.state === 'live' && Date.now() > entry.quietUntil) activityHandler(paneId)
})

/* Einstellungen live auf alle Terminals anwenden */
useSettings.subscribe((state, prev) => {
  if (state.settings === prev.settings && state.dark === prev.dark) return
  const opts = optionsFrom(state.settings, state.dark)
  for (const entry of entries.values()) {
    const fontChanged =
      entry.term.options.fontFamily !== opts.fontFamily ||
      entry.term.options.fontSize !== opts.fontSize ||
      entry.term.options.lineHeight !== opts.lineHeight ||
      entry.term.options.letterSpacing !== opts.letterSpacing
    entry.term.options = opts
    if (fontChanged) {
      // WebGL-Zeichenatlas neu aufbauen, dann neu einpassen.
      entry.webgl?.clearTextureAtlas()
      scheduleFit(entry)
    }
  }
})
