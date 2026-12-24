import { create } from 'zustand'
import { paneIds, removePane, splitPane, type PaneLayout, type SplitDirection } from '@shared/layout'
import { pinnedFirst, tabsToClose, type CloseScope } from '@shared/tabGroup'
import { newId } from '@shared/tree'
import { isOneOffId } from '@shared/oneOff'
import { addRecent, type SavedTab, type SavedTabs } from '@shared/workspace'
import { isSharedId } from '@shared/sharedSessions'
import { colorTarget, DEFAULT_PORTS, hasHost, type ConnectOverride, type ConnStatus, type Failure, type Protocol, type SessionColor } from '@shared/types'
import { focusFileList, focusLoginForm, setFocusRestorer } from '@/lib/focus'
import { addSerialDevice, portLabel, type SerialOptions, type SerialPort } from '@shared/serial'
import type { StreamSource } from '@shared/api'
import type { NoticeEvent } from '@shared/tabNotice'
import { vncConnect, vncDispose, vncFocus } from '@/lib/vnc'
import { rdpConnect, rdpDispose, rdpFiles, rdpFocus } from '@/lib/rdp'
import { api, isWindows } from '@/lib/util'
import {
  clearUnused,
  createPane,
  showHeader,
  disposePane,
  focusPane,
  getEntry,
  onCancelConnecting,
  onCloseDead,
  onRevive,
  onTerminalActivity,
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
import { useTabHeaders } from './tabHeaders'
import { clearNotice, getNotice, setNoticeRetrying, showNotice } from './tabNotices'
import { useWorkspace } from './workspace'
import { flushSettings, sessionTarget, useColor, userAtHost, useSettings } from './settings'
import { toast } from './toasts'
import { hasActiveTransfers } from './transfers'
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
  kind: Exclude<Protocol, 'sftp'> | 'local' | 'remoting'
  /** Serial connections: port and settings in use. Without a session (`sessionId` empty) for ports opened from the list. */
  serial?: { path: string; options: SerialOptions; deviceKey?: string }
  /** SFTP session: its tabs show files, and no commands are run on the server */
  filesOnly?: boolean
  /** Leer bei lokalen Verbindungen */
  sessionId: string
  /** „Verbinden als …“: einmalig anderer Benutzer/andere Anmeldung */
  override?: ConnectOverride
  label: string
  /** Missing: the default color from the settings, see useConnColor */
  color?: SessionColor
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
  /** Tab shows the files of this computer and of the server (instead of a shell) */
  files?: boolean
  /** Pinned tabs come first in their group and stay open when several tabs are closed at once */
  pinned?: boolean
  /** Name given by the user, shown instead of the session name */
  name?: string
  /** New output since the tab was last visible */
  activity?: boolean
}

/** A closed tab that can be opened again */
export interface ClosedTab {
  tab: SavedTab
  groupId: string
  index: number
}
const CLOSED_MAX = 20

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

export interface TabsState {
  terms: Record<string, Term>
  groups: Record<string, Group>
  /** Blätter = Gruppen-IDs; null = nichts offen */
  layout: PaneLayout | null
  activeGroupId: string | null
  conns: Record<string, Conn>
  sftpOpen: boolean
  /** Tabs closed since the start, newest last */
  closed: ClosedTab[]

  openSession(sessionId: string, opts?: { background?: boolean; override?: ConnectOverride; groupId?: string; files?: boolean }): string | null
  /** File tab of an SSH session; uses the open connection of the session, if there is one */
  openFiles(sessionId: string): string | null
  /** Open a local terminal (shell on this computer); without `shell` the one from the settings */
  openLocal(groupId?: string, shell?: string): string
  /** Terminal on a detected serial port; shows the tab that already uses the port, if there is one */
  openSerial(port: SerialPort, options: SerialOptions, groupId?: string): string
  /** New terminal next to `termId`: same SSH connection, or another local shell. Not for remote desktops. */
  duplicate(termId: string): void
  closeTab(termId: string): Promise<void>
  /** Close the other tabs of the group, or those on one side; pinned tabs stay open */
  closeTabs(termId: string, scope: CloseScope): Promise<void>
  setPinned(termId: string, pinned: boolean): void
  /** Empty name: back to the name of the session */
  rename(termId: string, name: string): void
  reopenClosed(): void
  /** Opens the tabs of the last start; SSH and RDP tabs stay disconnected until the user connects them */
  restore(saved: SavedTabs): void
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
  /** Connect again; an active connection is closed first, after a confirmation */
  reconnect(termId: string): Promise<void>
}

export const useTabs = create<TabsState>((set, get) => ({
  terms: {},
  groups: {},
  layout: null,
  activeGroupId: null,
  conns: {},
  sftpOpen: false,
  closed: [],

  openSession(sessionId, opts) {
    // A serial port can only be open once
    const inUse = serialTermOf((c) => c.sessionId === sessionId)
    if (inUse) {
      if (!opts?.background) get().activate(inUse)
      return inUse
    }
    const conn = newSessionConn(sessionId, opts?.override)
    if (!conn) return null
    touchRecent(sessionId)
    set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = addTerm(conn.id, opts?.groupId, { activate: !opts?.background, files: opts?.files })
    void connectConn(conn.id)
    return termId
  },

  openFiles(sessionId) {
    const open = Object.values(get().conns).filter((c) => c.kind === 'ssh' && c.sessionId === sessionId && !c.override)
    const conn = open.find((c) => c.status === 'ready') ?? open.find((c) => c.status === 'connecting')
    if (!conn) return get().openSession(sessionId, { files: true })
    touchRecent(sessionId)
    const termId = addTerm(conn.id, undefined, { files: true })
    startTermOnConn(conn, termId)
    return termId
  },

  openLocal(groupId, shell) {
    const conn = newLocalConn(shell)
    set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = addTerm(conn.id, groupId)
    void openShellFor(conn.id, termId, false)
    return termId
  },

  openSerial(port, options, groupId) {
    const inUse = serialTermOf((c) => c.serial?.path === port.path)
    if (inUse) {
      get().activate(inUse)
      return inUse
    }
    const conn: Conn = {
      id: newId(),
      kind: 'serial',
      serial: { path: port.path, options, deviceKey: port.deviceKey },
      sessionId: '',
      label: portLabel(port.path),
      status: 'idle',
      sftpPath: null
    }
    set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = addTerm(conn.id, groupId)
    void connectConn(conn.id)
    return termId
  },

  duplicate(termId) {
    const term = get().terms[termId]
    const group = groupOf(termId)
    if (!term || !group) return
    const conn = get().conns[term.connId]
    if (!conn) return
    // A second remote desktop would take over the session; Windows action tabs only run their action
    if (!canDuplicate(conn)) return
    const id =
      conn.kind === 'local'
        ? get().openLocal(group.id, conn.shell)
        : conn.kind === 'ssh'
          ? addTerm(conn.id, group.id, { files: term.files })
          : get().openSession(conn.sessionId, { groupId: group.id })
    if (!id) return
    get().moveTo(id, group.id, group.tabs.indexOf(termId) + 1)
    if (conn.kind === 'ssh') startTermOnConn(conn, id)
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
            : term?.files
              ? t('Running transfers will be cancelled.')
              : closesOnlyConnection(connOfTerm(termId))
                ? t('The connection will be closed.')
                : connOfTerm(termId)?.kind === 'command'
                  ? t('The command will be terminated.')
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

  rename(termId, name) {
    const term = get().terms[termId]
    if (term) set({ terms: { ...get().terms, [termId]: { ...term, name: name.trim() || undefined } } })
  },

  reopenClosed() {
    const closed = [...get().closed]
    let last = closed.pop()
    // Sessions deleted in the meantime cannot be opened again
    while (last && last.tab.kind === 'session' && !getSession(last.tab.sessionId)) last = closed.pop()
    set({ closed })
    if (!last) return
    const { tab, index } = last
    const groupId = get().groups[last.groupId] ? last.groupId : undefined
    let termId: string | null
    const shared = tab.kind === 'session' ? get().conns[tab.conn] : undefined
    if (tab.kind === 'local') termId = get().openLocal(groupId, tab.shell)
    else if (shared?.kind === 'ssh') {
      // Another tab still uses the connection: no new login
      termId = addTerm(shared.id, groupId, { files: tab.kind === 'session' && tab.files })
      startTermOnConn(shared, termId)
    } else termId = get().openSession(tab.sessionId, { groupId, override: tab.override, files: tab.files })
    if (!termId) return
    if (tab.name) get().rename(termId, tab.name)
    if (groupId) get().moveTo(termId, groupId, index)
    if (tab.pinned) get().setPinned(termId, true)
  },

  restore(saved) {
    const terms: Record<string, Term> = {}
    const conns: Record<string, Conn> = {}
    const groups: Record<string, Group> = {}
    /** Saved connection → restored connection */
    const connIds = new Map<string, string>()
    for (const g of saved.groups) {
      const tabs: string[] = []
      for (const tab of g.tabs) {
        const known = tab.kind === 'session' ? connIds.get(tab.conn) : undefined
        const conn = known ? conns[known]! : tab.kind === 'local' ? newLocalConn(tab.shell) : savedConn(tab)
        conns[conn.id] = conn
        if (tab.kind === 'session' && conn.kind === 'ssh') connIds.set(tab.conn, conn.id)
        const termId = newId()
        createPane(termId, termId)
        const used = Object.values(terms).filter((x) => conns[x.connId]?.label === conn.label)
        terms[termId] = { id: termId, connId: conn.id, seq: used.length + 1, pinned: tab.pinned, name: tab.name, ...((tab.kind === 'session' && tab.files) || conn.filesOnly ? { files: true } : {}) }
        tabs.push(termId)
      }
      groups[g.id] = { id: g.id, tabs: pinnedFirst(tabs, (id) => !!terms[id]?.pinned), active: tabs[g.active] ?? tabs[0]! }
    }
    set({ terms, conns, groups, layout: saved.layout, activeGroupId: saved.activeGroup })
    for (const term of Object.values(terms)) {
      const conn = conns[term.connId]!
      if (conn.kind === 'local') void openShellFor(conn.id, term.id, false)
      else if (!isDesktop(conn)) markDead(term.id, t('Not connected.'), t('Enter: connect · Esc: close tab'), 'info')
    }
    const active = activeTermId()
    if (active) focusSoon(active)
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
      } else if (conn?.kind === 'remoting') {
        return
      } else if (conn?.kind === 'serial') {
        toast.info(t('A serial port can be open in one tab only.'))
        return
      } else if (conn && conn.kind !== 'ssh') {
        conn = newSessionConn(conn.sessionId)
        isNew = true
      }
    } else if (target.type === 'local') {
      conn = newLocalConn(target.shell)
      isNew = true
    } else {
      const inUse = serialTermOf((c) => c.sessionId === target.sessionId)
      if (inUse) return get().activate(inUse)
      conn = newSessionConn(target.sessionId, target.override)
      isNew = true
    }
    if (!conn) return
    if (target.type === 'session') touchRecent(target.sessionId)
    if (isNew) set({ conns: { ...get().conns, [conn.id]: conn } })
    const termId = newId()
    createPane(termId, termId)
    const files = conn.filesOnly || (target.type === 'same' && sourceTerm?.files)
    set({ terms: { ...get().terms, [termId]: { id: termId, connId: conn.id, seq: nextSeq(conn.id), ...(files ? { files: true } : {}) } } })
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
      const conn = windows ? newRemotingConn(sessionId) : newSessionConn(sessionId)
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

  async reconnect(termId) {
    const conn = connOfTerm(termId)
    if (!conn || conn.status === 'connecting') return
    if (conn.kind === 'local') {
      if (getEntry(termId)?.state !== 'live') void openShellFor(conn.id, termId, false)
      return
    }
    if (conn.kind === 'remoting') return
    if (conn.status === 'ready') {
      const count = termsOfConn(conn.id).length
      const ok = await confirmDialog({
        title: t('Reconnect “{name}”?', { name: conn.label }),
        message:
          count > 1
            ? t('The connection is used by {count} tabs. It will be closed and all programs running in these tabs will be terminated.', { count })
            : conn.filesOnly
              ? t('The connection will be closed. Running transfers are interrupted and can be continued afterwards.')
              : closesOnlyConnection(conn)
                ? t('The connection will be closed.')
                : conn.kind === 'command'
                  ? t('The command will be terminated and started again.')
                  : t('The connection will be closed and all running programs will be terminated.'),
        confirmLabel: t('Reconnect'),
        danger: true
      })
      // The connection may have ended or been closed while the question was open
      if (!ok || connecting.has(conn.id) || !get().conns[conn.id]) return
      if (conn.kind === 'rdp') api.rdp.close(conn.id)
      else if (conn.kind === 'vnc') api.vnc.close(conn.id)
      else if (isStream(conn)) {
        api.ssh.closeShell(termId)
        endTermsOf(conn.id, t('Disconnected.'))
      } else {
        endTermsOf(conn.id, t('Disconnected.'))
        await api.ssh.disconnect(conn.id)
      }
      patchConn(conn.id, { status: 'closed' })
    }
    void connectConn(conn.id, termId)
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

/** The active tab shows files instead of a terminal */
export function activeIsFiles(s = useTabs.getState()): boolean {
  const g = s.activeGroupId ? s.groups[s.activeGroupId] : undefined
  return !!(g && s.terms[g.active]?.files)
}

/** Hook: color of a tab. It follows the settings while the tab is open, unless the session has a color of its own */
export function useConnColor(conn: Conn | undefined): SessionColor {
  return useColor(conn?.filesOnly ? 'sftp' : colorTarget(conn?.kind ?? 'local'), conn?.color)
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
  if (term?.name) return term.name
  // Session name in parentheses: same-named files from different hosts stay apart (also side by side)
  if (term?.editor) return `${term.editor.name} (${conn.label})`
  if (term?.files && !conn.filesOnly) return t('Files ({name})', { name: base })
  return term?.action ? `${term.action.name} · ${base}` : base
}

/** Title of a tab in two parts, so that the number of same-named tabs, e.g. " (2)", stays readable when the name is cut off. */
export function termTitleParts(termId: string, s = useTabs.getState()): { name: string; number: string } {
  const title = termTitle(termId, s)
  const term = s.terms[termId]
  const number = term && !term.name && term.seq > 1 ? ` (${term.seq})` : ''
  return number && title.endsWith(number) ? { name: title.slice(0, -number.length), number } : { name: title, number: '' }
}

/** Tooltip of a tab: the title, for editor tabs also the full path of the file, for renamed tabs also the session. */
export function termTooltip(termId: string, s = useTabs.getState()): string {
  const editor = s.terms[termId]?.editor
  const title = termTitle(termId, s)
  if (editor) return `${title}\n${editor.path}`
  const label = connOfTerm(termId, s)?.label
  return s.terms[termId]?.name && label ? `${title}\n${label}` : title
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

/** SFTP sessions use an SSH connection */
function connKind(protocol: Protocol): Exclude<Protocol, 'sftp'> {
  return protocol === 'sftp' ? 'ssh' : protocol
}

/** Terminal without SSH: every tab has its own connection, which ends together with the terminal */
export function isStream(conn: Pick<Conn, 'kind'>): boolean {
  return conn.kind === 'serial' || conn.kind === 'telnet' || conn.kind === 'command'
}

/** Remote screen instead of a terminal */
export function isDesktop(conn: Pick<Conn, 'kind'>): boolean {
  return conn.kind === 'rdp' || conn.kind === 'vnc'
}

/** Whether a second tab can be opened next to the first one: never a second desktop or serial port */
export function canDuplicate(conn: Pick<Conn, 'kind'>): boolean {
  return !isDesktop(conn) && conn.kind !== 'remoting' && conn.kind !== 'serial'
}

/** No programs of the user depend on the connection as far as LinTerm knows */
function closesOnlyConnection(conn: Conn | undefined): boolean {
  return conn?.kind === 'serial' || conn?.kind === 'telnet' || conn?.kind === 'vnc'
}

/** Tab with an open or opening serial port */
export function serialTermOf(match: (conn: Conn) => boolean, s = useTabs.getState()): string | null {
  const term = Object.values(s.terms).find((x) => {
    const conn = s.conns[x.connId]
    return conn?.kind === 'serial' && (conn.status === 'ready' || conn.status === 'connecting') && match(conn)
  })
  return term?.id ?? null
}

function newSessionConn(sessionId: string, override?: ConnectOverride): Conn | undefined {
  const session = getSession(sessionId)
  if (!session) return undefined
  return {
    id: newId(),
    kind: connKind(session.config.protocol),
    ...(session.config.protocol === 'sftp' ? { filesOnly: true } : {}),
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
  return { id: newId(), kind: 'local', sessionId: '', label: shellLabel(shell) ?? t('Local'), status: 'ready', sftpPath: null, shell }
}

/** Connection of a tab from the last start, not connected yet */
function savedConn(tab: Extract<SavedTab, { kind: 'session' }>): Conn {
  const conn = newSessionConn(tab.sessionId, tab.override) ?? {
    // A shared session file may not be reachable yet
    id: newId(),
    kind: connKind(tab.protocol),
    ...(tab.protocol === 'sftp' ? { filesOnly: true } : {}),
    sessionId: tab.sessionId,
    override: tab.override,
    label: tab.label,
    status: 'idle' as const,
    sftpPath: null
  }
  return { ...conn, message: t('Not connected.') }
}

/** What is needed to open the tab again; null for tabs that only run an action or edit a file */
function savedTab(termId: string, s = useTabs.getState()): SavedTab | null {
  const term = s.terms[termId]
  const conn = term && s.conns[term.connId]
  if (!term || !conn || term.action || term.editor || conn.kind === 'remoting') return null
  // Ports opened from the list have no session to come back to
  if (conn.kind === 'serial' && !conn.sessionId) return null
  const base = { pinned: !!term.pinned, name: term.name }
  if (conn.kind === 'local') return { ...base, kind: 'local', shell: conn.shell }
  return { ...base, kind: 'session', sessionId: conn.sessionId, conn: conn.id, override: conn.override, label: conn.label, protocol: conn.filesOnly ? 'sftp' : conn.kind, files: term.files }
}

/** The open tabs for the next start. One-off connections are not saved. */
export function snapshotTabs(s = useTabs.getState()): SavedTabs | null {
  let layout = s.layout
  if (!layout) return null
  const groups: SavedTabs['groups'] = []
  for (const id of paneIds(layout)) {
    const group = s.groups[id]
    const kept = (group?.tabs ?? []).flatMap((termId) => {
      const tab = savedTab(termId, s)
      return tab && !(tab.kind === 'session' && isOneOffId(tab.sessionId)) ? [{ termId, tab }] : []
    })
    if (kept.length === 0) layout = layout && removePane(layout, id)
    else groups.push({ id, tabs: kept.map((k) => k.tab), active: Math.max(0, kept.findIndex((k) => k.termId === group?.active)) })
  }
  return layout ? { layout, groups, activeGroup: groups.some((g) => g.id === s.activeGroupId) ? s.activeGroupId : null } : null
}

/** Whether a saved tab can be opened: deleted sessions are left out, sessions of unreachable shared files are kept */
export function canRestore(tab: SavedTab): boolean {
  return tab.kind === 'local' || isSharedId(tab.sessionId) || !!getSession(tab.sessionId)
}

function touchRecent(sessionId: string): void {
  if (isOneOffId(sessionId)) return
  const { data, save } = useWorkspace.getState()
  const recent = addRecent(data.recent, sessionId)
  const recentAt = Object.fromEntries(Object.entries({ ...data.recentAt, [sessionId]: Date.now() }).filter(([id]) => recent.includes(id)))
  save({ recent, recentAt })
}

/** Neues Terminal in eine (bestehende oder neue) Gruppe legen. */
function addTerm(connId: string, groupId: string | undefined, opts: { activate?: boolean; action?: TermAction; editor?: TermEditor; files?: boolean } = {}): string {
  const termId = newId()
  createPane(termId, termId)
  const s = useTabs.getState()
  const terms = {
    ...s.terms,
    [termId]: {
      id: termId,
      connId,
      seq: nextSeq(connId),
      ...(opts.action ? { action: opts.action } : {}),
      ...(opts.editor ? { editor: opts.editor } : {}),
      ...(!opts.action && !opts.editor && (opts.files || s.conns[connId]?.filesOnly) ? { files: true } : {})
    }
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
  const group = groupOf(termId, s.groups)
  const tab = savedTab(termId, s)
  if (group && tab) useTabs.setState({ closed: [...s.closed, { tab, groupId: group.id, index: group.tabs.indexOf(termId) }].slice(-CLOSED_MAX) })
  detachTerm(termId)
  const terms = { ...useTabs.getState().terms }
  delete terms[termId]
  useTabs.setState({ terms })
  api.ssh.closeShell(termId)
  // Entered secret values are discarded once no tab can run the action again
  const token = term.action?.secretsToken
  if (token && !Object.values(terms).some((tid) => tid.action?.secretsToken === token)) api.actions.releaseSecrets(token)
  disposePane(termId)
  clearNotice(termId)
  rdpDispose(termId)
  vncDispose(termId)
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
  if (c.kind === 'vnc') api.vnc.close(connId)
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
      if (anyModalOpen() || document.activeElement?.closest('[role="dialog"]:not([data-login-form]), [role="menu"]')) return
      if (focusLoginForm(termId) || focusFileList(termId)) return
      const kind = connOfTerm(termId)?.kind
      if (kind === 'rdp') rdpFocus(termId)
      else if (kind === 'vnc') vncFocus(termId)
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
  if (conn && isDesktop(conn)) return conn.status === 'ready'
  // The files of a connection that other tabs still use can be closed at any time
  if (conn && useTabs.getState().terms[termId]?.files) return termsOfConn(conn.id).length === 1 && hasActiveTransfers(conn.id)
  return getEntry(termId)?.state === 'live'
}

export function isPinned(termId: string): boolean {
  return !!useTabs.getState().terms[termId]?.pinned
}

function markDead(termId: string, text: string, hint: string, kind: 'info' | 'error' | 'ok' = 'error'): void {
  clearNotice(termId)
  setPaneState(termId, 'dead')
  writeStatus(termId, kind, text, hint)
  focusEnded(termId)
}

/** Shows that the connection of a tab failed or ended: in the header, or below the output of a used terminal */
function markDisconnected(termId: string, event: Omit<NoticeEvent, 'place'>): void {
  setPaneState(termId, 'dead')
  showNotice(termId, { ...event, place: getEntry(termId)?.used ? 'bar' : 'header' })
  focusEnded(termId)
}

function connectFailed(termId: string, { error, tips }: Failure): void {
  markDisconnected(termId, error === t('Cancelled') ? { kind: 'cancelled', text: '' } : { kind: 'failed', text: error, tips })
}

/** Announces a connection attempt. Further attempts only change the notice, so that they do not fill the terminal. */
function announceAttempt(termId: string, text: string | null): void {
  const notice = getNotice(termId)
  setPaneState(termId, 'idle')
  if (notice?.place === 'header') clearUnused(termId)
  if (text !== null && (notice?.place !== 'bar' || notice.kind === 'lost')) writeStatus(termId, 'info', text)
  setNoticeRetrying(termId)
}

function focusEnded(termId: string): void {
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

/** Marks everything that runs on a connection as ended */
function endTermsOf(connId: string, text: string): void {
  for (const tid of termsOfConn(connId)) {
    const action = useTabs.getState().terms[tid]?.action
    if (action && (action.state === 'running' || action.state === 'pending')) patchAction(tid, { state: 'failed' })
    if (getEntry(tid)?.state === 'live') markDisconnected(tid, { kind: 'lost', text: text === t('Disconnected.') ? '' : text })
  }
}

/**
 * Connects and starts the tabs of the connection. Actions and editors that already ended start again
 * only in the tab the user connected from (`from`): a script must never run a second time on its own.
 */
async function connectConn(connId: string, from?: string): Promise<void> {
  if (connecting.has(connId)) return
  const conn = useTabs.getState().conns[connId]
  if (!conn) return
  if (conn.kind === 'local' || conn.kind === 'remoting') {
    for (const tid of termsOfConn(connId)) if (getEntry(tid)?.state !== 'live') void openShellFor(connId, tid, false)
    return
  }
  if (conn.kind === 'serial' && !conn.sessionId) return connectStream(conn)
  const session = getSession(conn.sessionId)
  if (!session) {
    for (const tid of termsOfConn(connId)) markDead(tid, t('This session was deleted.'), t('Esc: close tab'))
    patchConn(connId, { status: 'error', message: t('Session deleted') })
    return
  }
  if (conn.kind === 'rdp') return connectRdp(conn)
  if (conn.kind === 'vnc') return connectVnc(conn)
  if (isStream(conn)) return connectStream(conn)
  connecting.add(connId)
  const ended = new Set(
    termsOfConn(connId).filter((tid) => {
      const term = useTabs.getState().terms[tid]
      return tid !== from && !!(term?.action || term?.editor) && getEntry(tid)?.state === 'dead'
    })
  )
  const waiting = (): string[] => termsOfConn(connId).filter((tid) => !ended.has(tid))
  try {
    const target = connTarget(conn)
    for (const tid of waiting()) {
      announceAttempt(tid, t('Connecting to {target} …', { target }))
    }
    patchConn(connId, { status: 'connecting', message: undefined })
    // Der Main-Prozess liest Session und Einstellungen aus seinem gespeicherten Stand → erst Speichern abwarten.
    await Promise.all([whenSaved(), flushSettings()])
    if (!useTabs.getState().conns[connId]) return
    const result = await api.ssh.connect(connId, conn.sessionId, conn.override)
    if (!useTabs.getState().conns[connId]) return
    if (!result.ok) {
      patchConn(connId, { status: 'error', message: result.error })
      for (const tid of waiting()) {
        if (useTabs.getState().terms[tid]?.action) patchAction(tid, { state: 'failed' })
        connectFailed(tid, result)
      }
      return
    }
    if (useSettings.getState().settings.showTabHeader) {
      await Promise.all(waiting().filter((tid) => isShell(tid)).map(showHeader))
      if (!useTabs.getState().conns[connId]) return
    }
    patchConn(connId, { status: 'ready' })
    waiting().forEach(clearNotice)
    let first = true
    for (const tid of waiting()) {
      await openShellFor(connId, tid, first)
      if (!useTabs.getState().terms[tid]?.files) first = false
    }
  } finally {
    connecting.delete(connId)
  }
}

/** Serial port, Telnet connection or command: one terminal with a connection of its own */
async function connectStream(conn: Conn): Promise<void> {
  const connId = conn.id
  const termId = termsOfConn(connId)[0]
  const entry = termId ? getEntry(termId) : undefined
  if (!termId || !entry || connecting.has(connId)) return
  connecting.add(connId)
  try {
    const reconnects = entry.used
    announceAttempt(termId, reconnects ? streamStartText(conn) : null)
    patchConn(connId, { status: 'connecting', message: undefined })
    await Promise.all([whenSaved(), flushSettings()])
    // Before the connection is opened: a device can send its output before the result arrives here
    // On Windows, the console of a new program clears the screen and places its output itself, over the header
    if (useSettings.getState().settings.showTabHeader && !(conn.kind === 'command' && isWindows)) {
      await whenOpened(termId)
      await showHeader(termId)
    }
    if (!useTabs.getState().conns[connId]) return
    if (!reconnects && !useTabHeaders.getState().heights[termId]) writeStatus(termId, 'info', streamStartText(conn))
    const source: StreamSource =
      conn.serial && !conn.sessionId ? { kind: 'serial', path: conn.serial.path, options: conn.serial.options } : { kind: 'session', sessionId: conn.sessionId }
    // Input is accepted from the start: the device may answer before the result arrives here
    const r = await api.stream.open(connId, termId, source, entry.term.cols, entry.term.rows)
    if (!useTabs.getState().conns[connId] || !getEntry(termId)) {
      if (r.ok) api.ssh.closeShell(termId)
      return
    }
    if (!r.ok) {
      patchConn(connId, { status: 'error', message: r.error })
      connectFailed(termId, r)
      return
    }
    patchConn(connId, { status: 'ready', ...(r.value.serial ? { serial: { deviceKey: conn.serial?.deviceKey, ...r.value.serial } } : {}) })
    clearNotice(termId)
    setPaneState(termId, 'live')
    if (activeTermId() === termId && !anyModalOpen()) focusSoon(termId)
  } finally {
    connecting.delete(connId)
  }
}

/** Waits until the terminal of a new tab is on the screen; one in a background tab stays without a header */
async function whenOpened(termId: string): Promise<void> {
  for (let i = 0; i < 20 && getEntry(termId)?.opened === false; i++) await new Promise((r) => setTimeout(r, 10))
}

function streamStartText(conn: Conn): string {
  if (conn.kind === 'serial') return t('Opening {port} …', { port: connTarget(conn) })
  return conn.kind === 'command' ? t('Starting “{command}” …', { command: connTarget(conn) }) : t('Connecting to {target} …', { target: connTarget(conn) })
}

/** Changes the settings of an open serial port; ports opened from the list keep them for the next time */
export async function updateSerial(termId: string, options: SerialOptions): Promise<void> {
  const conn = connOfTerm(termId)
  if (!conn?.serial) return
  const res = await api.serial.update(termId, options)
  if (!res.ok) return void toast.error(t('The settings of the serial port were not changed.'), res.error)
  patchConn(conn.id, { serial: { ...conn.serial, options } })
  const { deviceKey } = conn.serial
  if (deviceKey && !conn.sessionId) rememberSerialDevice(deviceKey, options)
}

export function rememberSerialDevice(deviceKey: string, options: SerialOptions): void {
  const { settings, update } = useSettings.getState()
  update({ serialDevices: addSerialDevice(settings.serialDevices, deviceKey, options) })
}

/** VNC: remote screen in the tab (noVNC) */
async function connectVnc(conn: Conn): Promise<void> {
  const termId = termsOfConn(conn.id)[0]
  const session = getSession(conn.sessionId)
  if (!termId || !session || connecting.has(conn.id)) return
  connecting.add(conn.id)
  try {
    await Promise.all([whenSaved(), flushSettings()])
    if (!useTabs.getState().conns[conn.id]) return
    const c = session.config
    await vncConnect(termId, conn.id, conn.sessionId, { viewOnly: !!c.vncViewOnly, clipboard: !c.vncNoClipboard }, (status, message) => {
      if (!useTabs.getState().conns[conn.id]) return
      patchConn(conn.id, { status, message })
      if (status === 'ready') {
        connecting.delete(conn.id)
        if (activeTermId() === termId) requestAnimationFrame(() => vncFocus(termId))
      }
    })
  } finally {
    connecting.delete(conn.id)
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

/** Address of a connection, e.g. "alice@web-01.example.com:2222" */
export function connTarget(conn: Conn): string {
  const session = getSession(conn.sessionId)
  if (conn.serial) return portLabel(conn.serial.path)
  if (!session) return ''
  if (!hasHost(session.config.protocol)) return sessionTarget(session.config)
  const { protocol, host, port, username, credential } = session.config
  const address = conn.override?.username !== undefined ? userAtHost(conn.override.username, host, protocol) : protocol === 'telnet' ? host : userAtHost(username, host, protocol, credential)
  return `${address}${port !== DEFAULT_PORTS[protocol] ? ':' + port : ''}`
}

/** Tab with a shell, not with an action or a file */
export function isShell(termId: string): boolean {
  const term = useTabs.getState().terms[termId]
  return !!term && !term.action && !term.editor
}

async function openShellFor(connId: string, termId: string, runStartup: boolean): Promise<void> {
  const entry = getEntry(termId)
  const conn = useTabs.getState().conns[connId]
  if (!entry || !conn) return
  if (useTabs.getState().terms[termId]?.action) return startAction(connId, termId)
  if (useTabs.getState().terms[termId]?.editor) return startEditor(connId, termId)
  if (useTabs.getState().terms[termId]?.files) {
    // Nothing to start: the file view appears as soon as the connection is ready
    setPaneState(termId, 'live')
    if (activeTermId() === termId && !anyModalOpen()) focusSoon(termId)
    return
  }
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

onRevive(retryConnection)
onCancelConnecting(cancelConnecting)

/** Connects a tab again whose connection failed or ended, or starts its shell again */
export function retryConnection(termId: string): void {
  const conn = connOfTerm(termId)
  if (!conn || conn.status === 'connecting') return
  if (isDesktop(conn) || isStream(conn)) {
    void connectConn(conn.id)
  } else if (conn.kind === 'local' || conn.status === 'ready') {
    setPaneState(termId, 'idle')
    void openShellFor(conn.id, termId, false)
  } else {
    void connectConn(conn.id, termId)
  }
}

/** Stops the new attempt of a tab that shows a notice; the attempt then ends as cancelled */
export function cancelConnecting(termId: string): void {
  const conn = connOfTerm(termId)
  if (conn?.status !== 'connecting' || !getNotice(termId)?.retrying) return
  if (conn.kind === 'ssh') api.ssh.disconnect(conn.id)
  else if (isStream(conn) && conn.kind !== 'command') api.ssh.closeShell(termId)
}

onTerminalActivity((termId) => {
  const s = useTabs.getState()
  const term = s.terms[termId]
  // Action tabs show their own state
  if (!term || term.activity || term.action || groupOf(termId, s.groups)?.active === termId) return
  useTabs.setState({ terms: { ...s.terms, [termId]: { ...term, activity: true } } })
})

// A tab that becomes visible has no news anymore
useTabs.subscribe((s, prev) => {
  if (s.groups === prev.groups) return
  const seen = Object.values(s.groups).filter((g) => s.terms[g.active]?.activity)
  if (seen.length === 0) return
  const terms = { ...s.terms }
  for (const g of seen) terms[g.active] = { ...terms[g.active]!, activity: false }
  useTabs.setState({ terms })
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
  endTermsOf(e.connId, e.message ?? t('Disconnected.'))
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
  // Below the output of a used terminal, the notice shows the progress
  for (const tid of termsOfConn(e.connId)) if (getNotice(tid)?.place !== 'bar') writeStep(tid, text, e.stage === 'agentRefused')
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

api.ssh.onShellClosed((termId, message) => {
  if (getEntry(termId)?.state !== 'live') return
  const conn = connOfTerm(termId)
  if (conn && isStream(conn)) {
    const command = conn.kind === 'command'
    const text = message ?? (command ? t('The command has ended.') : t('Disconnected.'))
    patchConn(conn.id, { status: 'closed', message: text })
    if (command) markDead(termId, text, t('Enter: start again · Esc: close tab'), message ? 'error' : 'info')
    else markDisconnected(termId, { kind: 'lost', text: message ?? '' })
    return
  }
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
