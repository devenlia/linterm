import { create } from 'zustand'
import { paneIds, removePane, splitPane, type PaneLayout, type SplitDirection } from '@shared/layout'
import { pinnedFirst, tabsToClose, type CloseScope } from '@shared/tabGroup'
import { newId } from '@shared/tree'
import type { ConnectOverride, ConnStatus, SessionColor } from '@shared/types'
import { setFocusRestorer } from '@/lib/focus'
import { rdpConnect, rdpDispose, rdpFiles, rdpFocus } from '@/lib/rdp'
import { api } from '@/lib/util'
import {
  createPane,
  disposePane,
  focusPane,
  getEntry,
  onCloseDead,
  onRevive,
  onTerminalFocus,
  setPaneState,
  writeStatus,
  writeStep
} from '@/lib/terminals'
import { getAction, whenActionsSaved } from './actions'
import { actionPlatform, protocolForPlatform } from '@shared/actions'
import { anyModalOpen, confirmDialog, useDialogs } from './dialogs'
import { getSession, whenSaved } from './sessions'
import { shellLabel } from './localShells'
import { flushSettings, userAtHost, useSettings } from './settings'
import { toast } from './toasts'
import { t, tk } from '@shared/i18n'

/**
 * Workspace:
 * - Das Layout teilt den Bereich in Gruppen (nebeneinander/untereinander).
 * - Jede Gruppe hat eigene Tabs; jeder Tab ist ein Terminal.
 * - Jedes Terminal nutzt eine Verbindung. Mehrere Terminals können sich eine
 *   SSH-Verbindung teilen (keine neue Anmeldung).
 */

export interface Conn {
  id: string
  /**
   * 'rdp' = Remotedesktop im Tab (IronRDP); 'remoting' = Windows action over PowerShell Remoting
   * (no lasting connection: each run signs in on its own, the session is an RDP session)
   */
  kind: 'ssh' | 'local' | 'rdp' | 'remoting'
  /** Leer bei lokalen Verbindungen */
  sessionId: string
  /** „Verbinden als …“: einmalig anderer Benutzer/andere Anmeldung */
  override?: ConnectOverride
  label: string
  color: SessionColor
  status: ConnStatus
  message?: string
  /** Zuletzt im SFTP-Panel besuchter Ordner */
  sftpPath: string | null
  /** RDP: letzte Anmeldung fehlgeschlagen → Passwort neu abfragen */
  retryAuth?: boolean
  /** Local terminals: ID of the shell (see shared/shells.ts); empty for the default shell of the user */
  shell?: string
}

export interface Term {
  /** Gleichzeitig die ID des xterm-Bereichs */
  id: string
  connId: string
  /** Feste Nummer bei gleichnamigen Terminals („Lokal (2)“) – ändert sich nicht beim Umsortieren */
  seq: number
  /** Tab führt eine Aktion aus (statt einer Shell) */
  action?: TermAction
  /** Tab shows a remote file in the terminal editor (instead of a shell) */
  editor?: TermEditor
  /** Pinned tabs come first in their group and stay open when several tabs are closed at once */
  pinned?: boolean
}

export interface TermEditor {
  /** Path on the server */
  path: string
  /** File name, for the tab title */
  name: string
  /** Opened with sudo (file browser in sudo mode) */
  sudo: boolean
}

export interface TermAction {
  actionId: string
  /** Name beim Start (für den Titel, auch wenn die Aktion später umbenannt wird) */
  name: string
  params: Record<string, string>
  /** Token for entered values of secret parameters (the values stay in the main process) */
  secretsToken: string | null
  state: 'pending' | 'running' | 'ok' | 'failed'
}

export interface Group {
  id: string
  /** Terminal-IDs in Tab-Reihenfolge */
  tabs: string[]
  active: string
}

/** Womit ein neues Terminal gefüllt wird. */
export type SplitTarget =
  | { type: 'same' }
  /** `shell` omitted: the shell from the settings */
  | { type: 'local'; shell?: string }
  | { type: 'session'; sessionId: string; override?: ConnectOverride }

export type DropSide = 'left' | 'right' | 'top' | 'bottom'

interface TabsState {
  terms: Record<string, Term>
  groups: Record<string, Group>
  /** Blätter = Gruppen-IDs; null = nichts offen */
  layout: PaneLayout | null
  activeGroupId: string | null
  conns: Record<string, Conn>
  sftpOpen: boolean

  openSession(sessionId: string, opts?: { background?: boolean; override?: ConnectOverride; groupId?: string }): string | null
  /** Open a local terminal (shell on this computer); without `shell` the one from the settings */
  openLocal(groupId?: string, shell?: string): string
  /** Neues Terminal mit gleicher Verbindung wie `termId` in derselben Gruppe */
  duplicate(termId: string): void
  closeTab(termId: string): Promise<void>
  /** Close the other tabs of the group, or those on one side; pinned tabs stay open */
  closeTabs(termId: string, scope: CloseScope): Promise<void>
  setPinned(termId: string, pinned: boolean): void
  closeActive(): void
  activate(termId: string): void
  cycleTab(delta: number): void
  cycleGroup(delta: number): void
  /** Terminal in eine Gruppe verschieben (auch Umsortieren innerhalb einer Gruppe); ohne `index` ans Ende */
  moveTo(termId: string, groupId: string, index?: number): void
  /** Terminal an den Rand einer Gruppe ziehen → neue Gruppe daneben */
  moveToSide(termId: string, groupId: string, side: DropSide): void
  /** Neue Gruppe rechts/unten der aktiven Gruppe mit neuem Terminal */
  split(direction: SplitDirection, target?: SplitTarget): void
  /** Aktion auf Sessions ausführen (je Session ein Tab; mehrere landen in einer neuen Gruppe) */
  runAction(actionId: string, sessionIds: string[], params: Record<string, string>, secretsToken: string | null): void
  /** Aktion auf der Verbindung eines offenen Tabs ausführen (neuer Tab, keine neue Anmeldung) */
  runActionOnTerm(termId: string, actionId: string, params: Record<string, string>, secretsToken: string | null): void
  /** Open a remote file in the terminal editor: new tab on the same connection, closes when the editor ends */
  openEditor(connId: string, path: string, sudo: boolean): string | null
  toggleSftp(open?: boolean): void
  setSftpPath(connId: string, path: string): void
  reconnect(termId: string): void
}

export const useTabs = create<TabsState>((set, get) => ({
  terms: {},
  groups: {},
  layout: null,
  activeGroupId: null,
  conns: {},
  sftpOpen: false,

  openSession(sessionId, opts) {
    const conn = newSshConn(sessionId, opts?.override)
    if (!conn) return null
    set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = addTerm(conn.id, opts?.groupId, { activate: !opts?.background })
    void connectConn(conn.id)
    return termId
  },

  openLocal(groupId, shell) {
    const conn = newLocalConn(shell)
    set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = addTerm(conn.id, groupId)
    void openShellFor(conn.id, termId, false)
    return termId
  },

  duplicate(termId) {
    const term = get().terms[termId]
    const group = groupOf(termId)
    if (!term || !group) return
    const conn = get().conns[term.connId]
    if (!conn) return
    if (conn.kind === 'local') {
      get().openLocal(group.id, conn.shell)
      return
    }
    // Windows action tabs only run their action
    if (conn.kind === 'remoting') return
    if (conn.kind === 'rdp') {
      get().openSession(conn.sessionId, { groupId: group.id })
      return
    }
    const id = addTerm(conn.id, group.id)
    startTermOnConn(conn, id)
  },

  async closeTab(termId) {
    if (!get().terms[termId]) return
    const { confirmCloseConnected } = useSettings.getState().settings
    if (confirmCloseConnected && isLive(termId)) {
      const term = get().terms[termId]
      const ok = await confirmDialog({
        title: t('Close “{name}”?', { name: termTitle(termId) }),
        message: term?.action
          ? t('The action is still running and will be aborted.')
          : term?.editor
            ? t('The editor will be closed. Unsaved changes will be lost.')
            : t('The shell will be closed and all running programs will be terminated.'),
        confirmLabel: t('Close'),
        danger: true
      })
      if (!ok) return
    }
    removeTerm(termId)
  },

  async closeTabs(termId, scope) {
    const group = groupOf(termId)
    if (!group) return
    const ids = tabsToClose(group.tabs, termId, scope, isPinned)
    if (ids.length === 1) return get().closeTab(ids[0]!)
    const live = ids.filter(isLive).length
    if (live > 0 && useSettings.getState().settings.confirmCloseConnected) {
      const ok = await confirmDialog({
        title: t('Close {count} tabs?', { count: ids.length }),
        message: t('Connected or running tabs: {count}. Their connections will be closed and all running programs will be terminated. Unsaved changes in editors will be lost.', {
          count: live
        }),
        confirmLabel: t('Close'),
        danger: true
      })
      if (!ok) return
    }
    // Show the tab that stays, instead of its neighbors one after the other while they are closed
    const now = groupOf(termId)
    if (now && ids.includes(now.active)) set({ groups: { ...get().groups, [now.id]: { ...now, active: termId } } })
    for (const id of ids) removeTerm(id)
  },

  setPinned(termId, pinned) {
    const term = get().terms[termId]
    const group = groupOf(termId)
    if (!term || !group) return
    set({ terms: { ...get().terms, [termId]: { ...term, pinned } } })
    set({ groups: { ...get().groups, [group.id]: { ...group, tabs: pinnedFirst(group.tabs, isPinned) } } })
  },

  closeActive() {
    const id = activeTermId()
    if (id) void get().closeTab(id)
  },

  activate(termId) {
    const group = groupOf(termId)
    if (!group) return
    set({ activeGroupId: group.id, groups: { ...get().groups, [group.id]: { ...group, active: termId } } })
    focusSoon(termId)
  },

  cycleTab(delta) {
    const group = activeGroup()
    if (!group || group.tabs.length < 2) return
    const i = group.tabs.indexOf(group.active)
    get().activate(group.tabs[(i + delta + group.tabs.length) % group.tabs.length]!)
  },

  cycleGroup(delta) {
    const { layout, activeGroupId, groups } = get()
    if (!layout) return
    const ids = paneIds(layout)
    if (ids.length < 2) return
    const i = ids.indexOf(activeGroupId ?? '')
    const next = groups[ids[(i + delta + ids.length) % ids.length]!]
    if (next) get().activate(next.active)
  },

  moveTo(termId, groupId, index) {
    const from = groupOf(termId)
    const target = get().groups[groupId]
    if (!from || !target) return
    if (from.id === groupId) {
      // Umsortieren: `index` bezieht sich auf die Liste VOR dem Entfernen
      const tabs = from.tabs.filter((tid) => tid !== termId)
      const oldIndex = from.tabs.indexOf(termId)
      let i = index ?? from.tabs.length
      if (oldIndex < i) i--
      tabs.splice(Math.max(0, Math.min(i, tabs.length)), 0, termId)
      set({ groups: { ...get().groups, [groupId]: { ...from, tabs: pinnedFirst(tabs, isPinned), active: termId } }, activeGroupId: groupId })
      focusSoon(termId)
      return
    }
    detachTerm(termId)
    const to = get().groups[groupId]
    if (!to) return
    const tabs = [...to.tabs]
    tabs.splice(Math.max(0, Math.min(index ?? tabs.length, tabs.length)), 0, termId)
    set({ groups: { ...get().groups, [groupId]: { ...to, tabs: pinnedFirst(tabs, isPinned), active: termId } }, activeGroupId: groupId })
    focusSoon(termId)
  },

  moveToSide(termId, groupId, side) {
    const from = groupOf(termId)
    const target = get().groups[groupId]
    if (!from || !target) return
    // Einziges Terminal einer Gruppe an deren eigenen Rand → nichts zu tun
    if (from.id === groupId && from.tabs.length === 1) return
    detachTerm(termId)
    const { layout } = get()
    if (!layout || !paneIds(layout).includes(groupId)) {
      // Zielgruppe ist beim Herauslösen verschwunden → einfach neue Gruppe
      createGroupWith(termId, null, 'horizontal', 'after')
      return
    }
    const direction: SplitDirection = side === 'left' || side === 'right' ? 'horizontal' : 'vertical'
    createGroupWith(termId, groupId, direction, side === 'left' || side === 'top' ? 'before' : 'after')
  },

  split(direction, target = { type: 'same' }) {
    const group = activeGroup()
    const sourceTerm = group ? get().terms[group.active] : undefined
    let conn: Conn | undefined
    let isNew = false
    if (target.type === 'same') {
      conn = sourceTerm ? get().conns[sourceTerm.connId] : undefined
      if (conn?.kind === 'local') {
        conn = newLocalConn(conn.shell)
        isNew = true
      } else if (conn?.kind === 'rdp') {
        conn = newSshConn(conn.sessionId)
        isNew = true
      } else if (conn?.kind === 'remoting') {
        return
      }
    } else if (target.type === 'local') {
      conn = newLocalConn(target.shell)
      isNew = true
    } else {
      conn = newSshConn(target.sessionId, target.override)
      isNew = true
    }
    if (!conn) return
    if (isNew) set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = newId()
    createPane(termId, termId)
    set({ terms: { ...get().terms, [termId]: { id: termId, connId: conn.id, seq: nextSeq(conn.id) } } })
    createGroupWith(termId, group?.id ?? null, direction, 'after')
    if (conn.kind === 'local') void openShellFor(conn.id, termId, false)
    else if (isNew) void connectConn(conn.id)
    else startTermOnConn(conn, termId)
  },

  runAction(actionId, sessionIds, params, secretsToken) {
    const def = getAction(actionId)
    if (!def) {
      if (secretsToken) api.actions.releaseSecrets(secretsToken)
      return
    }
    const windows = actionPlatform(def) === 'windows'
    const ids = sessionIds.filter((id) => getSession(id)?.config.protocol === protocolForPlatform(actionPlatform(def)))
    const multi = ids.length > 1 && get().layout !== null
    let groupId: string | undefined
    ids.forEach((sessionId, i) => {
      const conn = windows ? newRemotingConn(sessionId) : newSshConn(sessionId)
      if (!conn) return
      set({ conns: { ...get().conns, [conn.id]: conn } })
      const action: TermAction = { actionId, name: def.name, params, secretsToken, state: 'pending' }
      let termId: string
      if (i === 0 && multi) {
        // Mehrere Hosts: eigene Gruppe rechts daneben
        termId = newId()
        createPane(termId, termId)
        set({ terms: { ...get().terms, [termId]: { id: termId, connId: conn.id, seq: nextSeq(conn.id), action } } })
        createGroupWith(termId, get().activeGroupId, 'horizontal', 'after')
      } else {
        termId = addTerm(conn.id, groupId, { activate: i === 0, action })
      }
      groupId ??= groupOf(termId)?.id
      void connectConn(conn.id)
    })
  },

  runActionOnTerm(termId, actionId, params, secretsToken) {
    const def = getAction(actionId)
    const conn = connOfTerm(termId)
    const group = groupOf(termId)
    if (!def || !conn || conn.kind !== 'ssh' || !group) {
      if (secretsToken) api.actions.releaseSecrets(secretsToken)
      return
    }
    const id = addTerm(conn.id, group.id, { action: { actionId, name: def.name, params, secretsToken, state: 'pending' } })
    if (conn.status === 'ready') void startAction(conn.id, id)
    else if (conn.status !== 'connecting') void connectConn(conn.id)
  },

  openEditor(connId, path, sudo) {
    const conn = get().conns[connId]
    if (!conn || conn.kind !== 'ssh') return null
    const name = path.replace(/\/+$/, '').split('/').pop() || path
    const group = activeGroup()
    const id = addTerm(conn.id, group?.id, { editor: { path, name, sudo } })
    if (conn.status === 'ready') void startEditor(conn.id, id)
    else if (conn.status !== 'connecting') void connectConn(conn.id)
    return id
  },

  toggleSftp(open) {
    const next = open ?? !get().sftpOpen
    // In the sidebar, the file browser is only visible while the sidebar is shown
    const settings = useSettings.getState()
    if (next && settings.settings.sftpPosition === 'sidebar' && !settings.settings.sidebarVisible) settings.update({ sidebarVisible: true })
    set({ sftpOpen: next })
  },

  setSftpPath(connId, path) {
    patchConn(connId, { sftpPath: path })
  },

  reconnect(termId) {
    const conn = connOfTerm(termId)
    if (!conn || conn.status === 'connecting') return
    if (conn.kind === 'local') {
      if (getEntry(termId)?.state !== 'live') void openShellFor(conn.id, termId, false)
      return
    }
    if (conn.status !== 'ready') void connectConn(conn.id)
  }
}))

/* ------------------------------------------------------------------ */
/* Abfragen                                                            */
/* ------------------------------------------------------------------ */

export function activeGroup(): Group | undefined {
  const { groups, activeGroupId } = useTabs.getState()
  return activeGroupId ? groups[activeGroupId] : undefined
}

export function activeTermId(): string | undefined {
  return activeGroup()?.active
}

export function groupOf(termId: string, groups = useTabs.getState().groups): Group | undefined {
  return Object.values(groups).find((g) => g.tabs.includes(termId))
}

export function connOfTerm(termId: string | undefined, s = useTabs.getState()): Conn | undefined {
  if (!termId) return undefined
  const tid = s.terms[termId]
  return tid ? s.conns[tid.connId] : undefined
}

/** Verbindung des aktiven Terminals. */
export function activeConn(s = useTabs.getState()): Conn | undefined {
  const g = s.activeGroupId ? s.groups[s.activeGroupId] : undefined
  return connOfTerm(g?.active, s)
}

/** Anzeigename eines Terminals; gleiche Namen werden durchnummeriert. */
export function termTitle(termId: string, s = useTabs.getState()): string {
  const conn = connOfTerm(termId, s)
  const seq = s.terms[termId]?.seq ?? 1
  if (!conn) return 'Terminal'
  const base = seq > 1 ? `${conn.label} (${seq})` : conn.label
  const term = s.terms[termId]
  // Session name in parentheses: same-named files from different hosts stay apart (also side by side)
  if (term?.editor) return `${term.editor.name} (${conn.label})`
  return term?.action ? `${term.action.name} · ${base}` : base
}

/** Tooltip of a tab: the title, for editor tabs also the full path of the file. */
export function termTooltip(termId: string, s = useTabs.getState()): string {
  const editor = s.terms[termId]?.editor
  const title = termTitle(termId, s)
  return editor ? `${title}\n${editor.path}` : title
}

/** Kleinste freie Nummer unter den Terminals mit gleichem Namen. */
function nextSeq(connId: string): number {
  const s = useTabs.getState()
  const label = s.conns[connId]?.label
  const used = new Set(
    Object.values(s.terms)
      .filter((tid) => s.conns[tid.connId]?.label === label)
      .map((tid) => tid.seq)
  )
  let n = 1
  while (used.has(n)) n++
  return n
}

/** Alle Terminals in Anzeigereihenfolge (Gruppen nach Layout, dann Tabs). */
export function allTermIds(s = useTabs.getState()): string[] {
  if (!s.layout) return []
  return paneIds(s.layout).flatMap((g) => s.groups[g]?.tabs ?? [])
}

/* ------------------------------------------------------------------ */
/* Interne Helfer                                                      */
/* ------------------------------------------------------------------ */

function newSshConn(sessionId: string, override?: ConnectOverride): Conn | undefined {
  const session = getSession(sessionId)
  if (!session) return undefined
  return {
    id: newId(),
    kind: session.config.protocol === 'rdp' ? 'rdp' : 'ssh',
    sessionId,
    override,
    label: override?.username ? t('{name} (as {user})', { name: session.name, user: override.username }) : session.name,
    color: session.config.color,
    status: 'idle',
    sftpPath: null
  }
}

function newRemotingConn(sessionId: string): Conn | undefined {
  const session = getSession(sessionId)
  if (!session) return undefined
  return { id: newId(), kind: 'remoting', sessionId, label: session.name, color: session.config.color, status: 'ready', sftpPath: null }
}

function newLocalConn(shell = useSettings.getState().settings.localShell): Conn {
  return { id: newId(), kind: 'local', sessionId: '', label: shellLabel(shell) ?? t('Local'), color: 'none', status: 'ready', sftpPath: null, shell }
}

/** Neues Terminal in eine (bestehende oder neue) Gruppe legen. */
function addTerm(connId: string, groupId: string | undefined, opts: { activate?: boolean; action?: TermAction; editor?: TermEditor } = {}): string {
  const termId = newId()
  createPane(termId, termId)
  const s = useTabs.getState()
  const terms = {
    ...s.terms,
    [termId]: { id: termId, connId, seq: nextSeq(connId), ...(opts.action ? { action: opts.action } : {}), ...(opts.editor ? { editor: opts.editor } : {}) }
  }
  const target = (groupId && s.groups[groupId]) || (s.activeGroupId ? s.groups[s.activeGroupId] : undefined)
  const activate = opts.activate !== false || !target
  if (target) {
    useTabs.setState({
      terms,
      groups: { ...s.groups, [target.id]: { ...target, tabs: [...target.tabs, termId], active: activate ? termId : target.active } },
      activeGroupId: activate ? target.id : s.activeGroupId
    })
  } else {
    const gid = newId()
    useTabs.setState({
      terms,
      groups: { ...s.groups, [gid]: { id: gid, tabs: [termId], active: termId } },
      layout: { type: 'pane', id: gid },
      activeGroupId: gid
    })
  }
  if (activate) focusSoon(termId)
  return termId
}

/** Neue Gruppe mit `termId` neben `besideGroupId` anlegen (oder als einzige Gruppe). */
function createGroupWith(termId: string, besideGroupId: string | null, direction: SplitDirection, position: 'before' | 'after'): void {
  const s = useTabs.getState()
  const gid = newId()
  const groups = { ...s.groups, [gid]: { id: gid, tabs: [termId], active: termId } }
  const layout: PaneLayout =
    s.layout && besideGroupId && paneIds(s.layout).includes(besideGroupId)
      ? splitPane(s.layout, besideGroupId, gid, direction, newId(), position)
      : s.layout
        ? splitPane(s.layout, paneIds(s.layout).at(-1)!, gid, direction, newId(), position)
        : { type: 'pane', id: gid }
  useTabs.setState({ groups, layout, activeGroupId: gid })
  focusSoon(termId)
}

/** Terminal aus seiner Gruppe lösen; leere Gruppen verschwinden. */
function detachTerm(termId: string): void {
  const s = useTabs.getState()
  const group = groupOf(termId, s.groups)
  if (!group) return
  const tabs = group.tabs.filter((tid) => tid !== termId)
  const groups = { ...s.groups }
  let layout = s.layout
  let activeGroupId = s.activeGroupId
  if (tabs.length === 0) {
    delete groups[group.id]
    layout = layout ? removePane(layout, group.id) : null
    if (activeGroupId === group.id) activeGroupId = layout ? (paneIds(layout)[0] ?? null) : null
  } else {
    const i = group.tabs.indexOf(termId)
    const active = group.active === termId ? (tabs[Math.min(i, tabs.length - 1)] ?? tabs[0]!) : group.active
    groups[group.id] = { ...group, tabs, active }
  }
  useTabs.setState({ groups, layout, activeGroupId })
}

function removeTerm(termId: string): void {
  const s = useTabs.getState()
  const term = s.terms[termId]
  if (!term) return
  detachTerm(termId)
  const terms = { ...useTabs.getState().terms }
  delete terms[termId]
  useTabs.setState({ terms })
  api.ssh.closeShell(termId)
  // Entered secret values are discarded once no tab can run the action again
  const token = term.action?.secretsToken
  if (token && !Object.values(terms).some((tid) => tid.action?.secretsToken === token)) api.actions.releaseSecrets(token)
  disposePane(termId)
  rdpDispose(termId)
  if (useDialogs.getState().searchPaneId === termId) useDialogs.getState().setSearchPane(null)
  // Verbindung trennen, wenn kein Terminal sie mehr nutzt
  if (!Object.values(terms).some((tid) => tid.connId === term.connId)) dropConn(term.connId)
  const next = activeTermId()
  if (next) focusSoon(next)
}

function patchConn(connId: string, patch: Partial<Conn>): void {
  useTabs.setState((s) => {
    const c = s.conns[connId]
    return c ? { conns: { ...s.conns, [connId]: { ...c, ...patch } } } : s
  })
}

function patchAction(termId: string, patch: Partial<TermAction>): void {
  useTabs.setState((s) => {
    const tid = s.terms[termId]
    return tid?.action ? { terms: { ...s.terms, [termId]: { ...tid, action: { ...tid.action, ...patch } } } } : s
  })
}

function dropConn(connId: string): void {
  const c = useTabs.getState().conns[connId]
  if (!c) return
  useTabs.setState((s) => {
    const conns = { ...s.conns }
    delete conns[connId]
    return { conns }
  })
  useDialogs.getState().cancelSshPromptsFor(connId)
  if (c.kind === 'ssh') void api.ssh.disconnect(connId)
  if (c.kind === 'rdp') api.rdp.close(connId)
}

function termsOfConn(connId: string): string[] {
  return allTermIds().filter((id) => useTabs.getState().terms[id]?.connId === connId)
}

/** Neues Terminal auf einer bestehenden SSH-Verbindung starten. */
function startTermOnConn(conn: Conn, termId: string): void {
  if (conn.status === 'ready') void openShellFor(conn.id, termId, false)
  else if (conn.status === 'closed' || conn.status === 'error') markDead(termId, t('Not connected.'), t('Enter: connect · Esc: close tab'))
  // 'connecting': connectConn öffnet die Shell, sobald die Verbindung steht
}

function focusSoon(termId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      // Ist inzwischen ein Dialog offen (z. B. Passwortabfrage direkt nach dem Host-Schlüssel),
      // darf ihm der Fokus nicht weggenommen werden – sonst landen Eingaben im falschen Feld.
      if (anyModalOpen() || document.activeElement?.closest('[role="dialog"], [role="menu"]')) return
      if (connOfTerm(termId)?.kind === 'rdp') rdpFocus(termId)
      else focusPane(termId)
    })
  )
}

/** Tab of a connected remote desktop of the session that shares the clipboard (for copying files to it) */
export function rdpTermWithFiles(sessionId: string, s = useTabs.getState()): string | null {
  for (const term of Object.values(s.terms)) {
    const conn = s.conns[term.connId]
    // The file link exists only while the remote desktop is connected
    if (conn?.kind === 'rdp' && conn.sessionId === sessionId && rdpFiles(term.id)) return term.id
  }
  return null
}

/** Läuft in diesem Tab noch etwas (Shell oder RDP-Sitzung)? */
export function isLive(termId: string): boolean {
  const conn = connOfTerm(termId)
  if (conn?.kind === 'rdp') return conn.status === 'ready'
  return getEntry(termId)?.state === 'live'
}

export function isPinned(termId: string): boolean {
  return !!useTabs.getState().terms[termId]?.pinned
}

function markDead(termId: string, text: string, hint: string, kind: 'info' | 'error' | 'ok' = 'error'): void {
  setPaneState(termId, 'dead')
  writeStatus(termId, kind, text, hint)
  // Enter/Esc only reach the hint when the terminal has keyboard focus. Focus may be elsewhere
  // (sidebar, file browser, tab bar or nowhere), so move it to the ended terminal if it is the
  // active tab, but never out of a field the user is typing in.
  if (activeTermId() === termId && !isTypingElsewhere()) focusSoon(termId)
}

/** Is the keyboard focus in a text field outside the terminals (e.g. a filter or rename field)? */
function isTypingElsewhere(): boolean {
  const el = document.activeElement
  if (!(el instanceof HTMLElement) || el.classList.contains('xterm-helper-textarea')) return false
  return el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
}

/* ------------------------------------------------------------------ */
/* Verbindungsablauf                                                   */
/* ------------------------------------------------------------------ */

const connecting = new Set<string>()

async function connectConn(connId: string): Promise<void> {
  if (connecting.has(connId)) return
  const conn = useTabs.getState().conns[connId]
  if (!conn) return
  if (conn.kind === 'local' || conn.kind === 'remoting') {
    for (const tid of termsOfConn(connId)) if (getEntry(tid)?.state !== 'live') void openShellFor(connId, tid, false)
    return
  }
  const session = getSession(conn.sessionId)
  if (!session) {
    for (const tid of termsOfConn(connId)) markDead(tid, t('This session was deleted.'), t('Esc: close tab'))
    patchConn(connId, { status: 'error', message: t('Session deleted') })
    return
  }
  if (conn.kind === 'rdp') return connectRdp(conn)
  connecting.add(connId)
  try {
    const { host, port, username, credential } = session.config
    const target = `${conn.override?.username !== undefined ? userAtHost(conn.override.username, host, 'ssh') : userAtHost(username, host, 'ssh', credential)}${port !== 22 ? ':' + port : ''}`
    for (const tid of termsOfConn(connId)) {
      setPaneState(tid, 'idle')
      writeStatus(tid, 'info', t('Connecting to {target} …', { target }))
    }
    patchConn(connId, { status: 'connecting', message: undefined })
    // Der Main-Prozess liest Session und Einstellungen aus seinem gespeicherten Stand → erst Speichern abwarten.
    await Promise.all([whenSaved(), flushSettings()])
    if (!useTabs.getState().conns[connId]) return
    const result = await api.ssh.connect(connId, conn.sessionId, conn.override)
    if (!useTabs.getState().conns[connId]) return
    if (!result.ok) {
      patchConn(connId, { status: 'error', message: result.error })
      for (const tid of termsOfConn(connId)) {
        if (useTabs.getState().terms[tid]?.action) patchAction(tid, { state: 'failed' })
        markDead(tid, result.error, result.error === t('Cancelled') ? t('Enter: connect · Esc: close tab') : t('Enter: retry · Esc: close tab'))
      }
      return
    }
    patchConn(connId, { status: 'ready' })
    let first = true
    for (const tid of termsOfConn(connId)) {
      await openShellFor(connId, tid, first)
      first = false
    }
  } finally {
    connecting.delete(connId)
  }
}

/** RDP: Sitzung im Tab aufbauen (IronRDP). */
async function connectRdp(conn: Conn): Promise<void> {
  const termId = termsOfConn(conn.id)[0]
  const session = getSession(conn.sessionId)
  if (!termId || !session || connecting.has(conn.id)) return
  connecting.add(conn.id)
  try {
    await Promise.all([whenSaved(), flushSettings()])
    if (!useTabs.getState().conns[conn.id]) return
    const c = session.config
    await rdpConnect(
      termId,
      conn.id,
      conn.sessionId,
      { retryAuth: !!conn.retryAuth, clipboard: c.rdpClipboard, resolution: c.rdpResolution },
      {
        status: (status, message) => {
          if (!useTabs.getState().conns[conn.id]) return
          patchConn(conn.id, { status, message, ...(status === 'ready' ? { retryAuth: false } : {}) })
          if (status === 'ready' && activeTermId() === termId) requestAnimationFrame(() => rdpFocus(termId))
        },
        authFailed: () => patchConn(conn.id, { retryAuth: true })
      }
    )
  } finally {
    connecting.delete(conn.id)
  }
}

async function openShellFor(connId: string, termId: string, runStartup: boolean): Promise<void> {
  const entry = getEntry(termId)
  const conn = useTabs.getState().conns[connId]
  if (!entry || !conn) return
  if (useTabs.getState().terms[termId]?.action) return startAction(connId, termId)
  if (useTabs.getState().terms[termId]?.editor) return startEditor(connId, termId)
  const r =
    conn.kind === 'local'
      ? await api.local.spawn(termId, entry.term.cols, entry.term.rows, conn.shell)
      : await api.ssh.openShell(connId, termId, entry.term.cols, entry.term.rows, runStartup)
  if (!getEntry(termId)) {
    // Terminal wurde inzwischen geschlossen.
    if (r.ok) api.ssh.closeShell(termId)
    return
  }
  if (r.ok) {
    setPaneState(termId, 'live')
    if (activeTermId() === termId && !anyModalOpen()) focusSoon(termId)
  } else markDead(termId, r.error, t('Enter: retry · Esc: close tab'))
}

const actionHint = (): string => t('Enter: run again · Esc: close tab')

/** Aktion im Tab starten (Verbindung steht bereits). */
async function startAction(connId: string, termId: string): Promise<void> {
  const entry = getEntry(termId)
  const action = useTabs.getState().terms[termId]?.action
  if (!entry || !action) return
  if (!getAction(action.actionId)) {
    patchAction(termId, { state: 'failed' })
    markDead(termId, t('The action “{name}” no longer exists.', { name: action.name }), t('Esc: close tab'))
    return
  }
  patchAction(termId, { state: 'running' })
  setPaneState(termId, 'idle')
  writeStatus(termId, 'info', t('Running “{name}” …', { name: action.name }))
  const conn = useTabs.getState().conns[connId]
  const remoting = conn?.kind === 'remoting'
  writeStep(termId, remoting ? t('Connecting over PowerShell Remoting and transferring script and files') : t('Transferring script and files over the SSH connection'))
  await whenActionsSaved()
  const r = remoting
    ? await api.actions.runRemoting(connId, conn.sessionId, termId, action.actionId, action.params, action.secretsToken)
    : await api.actions.run(connId, termId, action.actionId, action.params, action.secretsToken, entry.term.cols, entry.term.rows)
  if (!getEntry(termId)) {
    if (r.ok) api.ssh.closeShell(termId)
    return
  }
  if (r.ok) {
    setPaneState(termId, 'live')
    if (activeTermId() === termId && !anyModalOpen()) focusSoon(termId)
  } else {
    patchAction(termId, { state: 'failed' })
    markDead(termId, r.error, actionHint())
  }
}

const editorHint = (): string => t('Enter: open again · Esc: close tab')

/** Open the file of an editor tab (the connection is ready). */
async function startEditor(connId: string, termId: string): Promise<void> {
  const entry = getEntry(termId)
  const editor = useTabs.getState().terms[termId]?.editor
  if (!entry || !editor) return
  setPaneState(termId, 'idle')
  writeStatus(termId, 'info', t('Opening “{name}” …', { name: editor.name }))
  // The main process reads the editor command from the saved settings
  await flushSettings()
  const r = await api.editor.open(connId, termId, editor.path, editor.sudo, entry.term.cols, entry.term.rows)
  if (!getEntry(termId)) {
    if (r.ok) api.ssh.closeShell(termId)
    return
  }
  if (r.ok) {
    setPaneState(termId, 'live')
    if (activeTermId() === termId && !anyModalOpen()) focusSoon(termId)
  } else markDead(termId, r.error, editorHint())
}

/** Enter in einem beendeten Terminal → neu starten bzw. neu verbinden. */
/** Esc in einem getrennten/beendeten Terminal → Tab schließen (läuft nichts mehr, also ohne Rückfrage). */
onCloseDead((termId) => removeTerm(termId))

onRevive((termId) => {
  const conn = connOfTerm(termId)
  if (!conn || conn.status === 'connecting') return
  if (conn.kind === 'rdp') {
    void connectConn(conn.id)
  } else if (conn.kind === 'local' || conn.status === 'ready') {
    setPaneState(termId, 'idle')
    void openShellFor(conn.id, termId, false)
  } else {
    void connectConn(conn.id)
  }
})

setFocusRestorer(() => {
  const id = activeTermId()
  if (!id) return false
  focusSoon(id)
  return true
})

onTerminalFocus((termId) => {
  const group = groupOf(termId)
  if (!group) return
  const s = useTabs.getState()
  if (s.activeGroupId === group.id && group.active === termId) return
  useTabs.setState({ activeGroupId: group.id, groups: { ...s.groups, [group.id]: { ...group, active: termId } } })
})

/* Ereignisse vom Main-Prozess */
api.ssh.onStatus((e) => {
  if (e.status !== 'closed' || !useTabs.getState().conns[e.connId]) return
  patchConn(e.connId, { status: 'closed', message: e.message })
  for (const tid of termsOfConn(e.connId)) {
    const action = useTabs.getState().terms[tid]?.action
    if (action && (action.state === 'running' || action.state === 'pending')) patchAction(tid, { state: 'failed' })
    if (getEntry(tid)?.state === 'live') markDead(tid, e.message ?? t('Disconnected.'), t('Enter: reconnect · Esc: close tab'))
  }
})

const STAGE_TEXT: Record<string, string> = {
  tcp: tk('Network connection established'),
  handshake: tk('Encryption negotiated'),
  agentRefused: tk('The SSH agent refused to sign. Trying other keys …')
}
const AUTH_TEXT: Record<string, string> = { password: tk('password'), key: tk('SSH key'), agent: tk('SSH agent / key') }

api.ssh.onStage((e) => {
  const method = AUTH_TEXT[e.detail ?? '']
  const stage = STAGE_TEXT[e.stage]
  const text = e.stage === 'auth' ? t('Authenticating with {method} …', { method: method ? t(method) : (e.detail ?? '') }) : stage && t(stage)
  if (!text) return
  for (const tid of termsOfConn(e.connId)) writeStep(tid, text, e.stage === 'agentRefused')
})

api.actions.onExit((termId, code, signal) => {
  const action = useTabs.getState().terms[termId]?.action
  if (!action || getEntry(termId)?.state !== 'live') return
  const ok = code === 0
  patchAction(termId, { state: ok ? 'ok' : 'failed' })
  const text = ok
    ? t('“{name}” completed successfully.', { name: action.name })
    : code === null
      ? t('“{name}” was aborted.', { name: action.name }) + (signal ? ` (${signal})` : '')
      : t('“{name}” failed (exit code {code}).', { name: action.name, code })
  markDead(termId, text, actionHint(), ok ? 'ok' : 'error')
})

api.editor.onExit((termId, code, signal) => {
  const editor = useTabs.getState().terms[termId]?.editor
  if (!editor || getEntry(termId)?.state !== 'live') return
  // Editor closed normally: the tab has done its job
  if (code === 0) return removeTerm(termId)
  const command = useSettings.getState().settings.terminalEditor
  const text =
    code === 127
      ? t('The editor “{command}” was not found on the host. Select another editor in the settings.', { command })
      : code === null
        ? t('The editor was terminated.') + (signal ? ` (${signal})` : '')
        : t('The editor exited with code {code}.', { code })
  markDead(termId, text, editorHint())
})

api.ssh.onShellClosed((termId) => {
  if (getEntry(termId)?.state !== 'live') return
  markDead(termId, t('Session ended.'), t('Enter: start a new shell · Esc: close tab'), 'info')
})

api.sessionLog.onError((_paneId, message) => {
  toast.error(t('Session log'), message)
})

api.ssh.onPrompt((e) => {
  if (!useTabs.getState().conns[e.connId]) {
    api.ssh.respondPrompt(e.requestId, { ok: false })
    return
  }
  useDialogs.getState().pushSshPrompt(e)
})

api.ssh.onPromptCancel((requestId) => {
  useDialogs.setState((s) => ({ sshPrompts: s.sshPrompts.filter((p) => p.requestId !== requestId) }))
})
