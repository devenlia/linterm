import { create } from 'zustand'
import type { SplitDirection } from '@shared/layout'
import type { SettingsPageId } from '@shared/settingsIndex'
import { isLoginPrompt } from '@shared/loginPrompts'
import type { ConflictDecision, SyncItem, TransferConflict } from '@shared/files'
import type { SerialPort } from '@shared/serial'
import type { PromptEvent, PromptResponse, SessionConfig, TreeNode } from '@shared/types'
import { api } from '@/lib/util'
import { useVault } from './vault'

/* ------------------------------------------------------------------ */
/* Bestätigen / Text eingeben (Promise-basiert)                        */
/* ------------------------------------------------------------------ */

export interface ConfirmRequest {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** Setting that turns this question off; the dialog then offers not to show it again */
  setting?: 'confirmCloseConnected' | 'confirmQuit'
}

export interface TextRequest {
  title: string
  message?: string
  label?: string
  initial?: string
  confirmLabel?: string
  /** Gibt eine Fehlermeldung zurück, wenn ungültig. */
  validate?: (value: string) => string | null
  /** Markiert beim Öffnen nur den Namen ohne Dateiendung. */
  selectBaseName?: boolean
  /** Eingabe verdeckt (Passwort/Passphrase) */
  password?: boolean
  cancelLabel?: string
}

type SettingsTab = SettingsPageId

/** Items that already exist in the target folder of a transfer */
export interface ConflictRequest {
  conflicts: TransferConflict[]
  /** Target folder as shown to the user */
  target: string
  /** Decision per name; null: the user cancelled the transfer */
  resolve: (decisions: Record<string, ConflictDecision> | null) => void
}

export interface PermissionsRequest {
  /** Name of the item, or the number of items */
  title: string
  /** Current permissions of the (first) item */
  mode: number
  hasFolder: boolean
  resolve: (choice: { mode: number; recursive: boolean } | null) => void
}

export interface SyncRequest {
  connId: string
  /** Name of the session */
  server: string
  localDir: string
  remoteDir: string
  resolve: (items: SyncItem[] | null) => void
}

type Pending =
  | { kind: 'confirm'; req: ConfirmRequest; resolve: (ok: boolean) => void }
  | { kind: 'text'; req: TextRequest; resolve: (value: string | null) => void }

/* ------------------------------------------------------------------ */
/* Globaler Dialog-Zustand                                             */
/* ------------------------------------------------------------------ */

/** Ziel für „Aktion ausführen“ */
export type ActionTarget = { kind: 'sessions'; sessionIds: string[] } | { kind: 'term'; termId: string }

export interface RunActionRequest {
  actionId: string
  target: ActionTarget
}

/** Sessions read from an export file, waiting for the user to confirm the import */
export interface SessionImportRequest {
  parentId: string | null
  /** Shown in the dialog, e.g. the file name */
  source: string
  /** Name for the folder that can be created for the import */
  folderName: string
  tree: TreeNode[]
  unsupported: number
}

type SessionPrefill = Partial<Pick<SessionConfig, 'protocol' | 'host' | 'port' | 'username' | 'serial' | 'serialDevice'> & { name: string }>

export type SerialDialogRequest =
  /** Before a port is opened, or to change its saved settings */
  | { mode: 'open' | 'edit'; port: SerialPort }
  /** Settings of the port that is open in a tab */
  | { mode: 'tab'; termId: string }

export type SessionEditorTarget =
  | { mode: 'create'; parentId: string | null; prefill?: SessionPrefill }
  | { mode: 'edit'; sessionId: string }

interface DialogState {
  pending: Pending | null
  /** Rückfragen vom SSH-Prozess (Host-Key, Passwort …), werden nacheinander gezeigt. */
  sshPrompts: PromptEvent[]
  sessionEditor: SessionEditorTarget | null
  settingsOpen: boolean
  settingsTab: SettingsTab
  /** Session-ID für den Dialog „Verbinden als …“ */
  connectAs: string | null
  paletteOpen: boolean
  /** Palette dient zur Auswahl für eine neue Gruppe (Teilen mit anderer Session) */
  paletteSplit: SplitDirection | null
  searchPaneId: string | null
  /** Aktionen verwalten (true = offen; Zeichenkette = diese Aktion auswählen) */
  actionsManager: true | string | null
  /** The script editor of the action manager fills the app window (until the manager closes) */
  actionsFullscreen: boolean
  /** Rückfrage vor dem Ausführen einer Aktion */
  runAction: RunActionRequest | null
  sessionImport: SessionImportRequest | null
  conflict: ConflictRequest | null
  permissions: PermissionsRequest | null
  sync: SyncRequest | null
  serialDialog: SerialDialogRequest | null

  openSessionEditor(target: SessionEditorTarget): void
  closeSessionEditor(): void
  setSettingsOpen(open: boolean, tab?: SettingsTab): void
  setConnectAs(sessionId: string | null): void
  setSerialDialog(req: SerialDialogRequest | null): void
  setPaletteOpen(open: boolean, split?: SplitDirection): void
  setSearchPane(paneId: string | null): void
  openActionsManager(selectId?: string): void
  closeActionsManager(): void
  setActionsFullscreen(on: boolean): void
  setRunAction(req: RunActionRequest | null): void
  setSessionImport(req: SessionImportRequest | null): void

  pushSshPrompt(e: PromptEvent): void
  answerSshPrompt(requestId: string, response: PromptResponse): void
  cancelSshPromptsFor(connId: string): void
}

export const useDialogs = create<DialogState>((set, get) => ({
  pending: null,
  sshPrompts: [],
  sessionEditor: null,
  settingsOpen: false,
  settingsTab: 'general',
  connectAs: null,
  paletteOpen: false,
  paletteSplit: null,
  searchPaneId: null,
  actionsManager: null,
  actionsFullscreen: false,
  runAction: null,
  sessionImport: null,
  conflict: null,
  permissions: null,
  sync: null,
  serialDialog: null,

  openSessionEditor: (target) => set({ sessionEditor: target, paletteOpen: false }),
  closeSessionEditor: () => set({ sessionEditor: null }),
  setSettingsOpen: (open, tab) => set((s) => ({ settingsOpen: open, paletteOpen: false, settingsTab: tab ?? s.settingsTab })),
  setPaletteOpen: (open, split) => set({ paletteOpen: open, paletteSplit: open ? (split ?? null) : null }),
  setConnectAs: (sessionId) => set({ connectAs: sessionId, paletteOpen: false }),
  setSerialDialog: (req) => set({ serialDialog: req, paletteOpen: false }),
  setSearchPane: (paneId) => set({ searchPaneId: paneId }),
  openActionsManager: (selectId) => set({ actionsManager: selectId ?? true, paletteOpen: false }),
  closeActionsManager: () => set({ actionsManager: null, actionsFullscreen: false }),
  setActionsFullscreen: (on) => set({ actionsFullscreen: on }),
  setRunAction: (req) => set({ runAction: req, paletteOpen: false }),
  setSessionImport: (req) => set({ sessionImport: req, paletteOpen: false }),

  pushSshPrompt: (e) => set({ sshPrompts: [...get().sshPrompts, e] }),
  answerSshPrompt(requestId, response) {
    api.ssh.respondPrompt(requestId, response)
    set({ sshPrompts: get().sshPrompts.filter((p) => p.requestId !== requestId) })
  },
  cancelSshPromptsFor(connId) {
    const [drop, keep] = partition(get().sshPrompts, (p) => p.connId === connId)
    for (const p of drop) api.ssh.respondPrompt(p.requestId, { ok: false })
    set({ sshPrompts: keep })
  }
}))

function partition<T>(arr: T[], pred: (t: T) => boolean): [T[], T[]] {
  const a: T[] = []
  const b: T[] = []
  for (const x of arr) (pred(x) ? a : b).push(x)
  return [a, b]
}

/* Warteschlange, falls mehrere Bestätigungen gleichzeitig angefragt werden. */
const queue: Pending[] = []

function showNext(): void {
  if (useDialogs.getState().pending) return
  const next = queue.shift()
  if (next) useDialogs.setState({ pending: next })
}

export function resolvePending(value: boolean | string | null): void {
  const p = useDialogs.getState().pending
  if (!p) return
  useDialogs.setState({ pending: null })
  if (p.kind === 'confirm') p.resolve(value === true)
  else p.resolve(typeof value === 'string' ? value : null)
  showNext()
}

/** Questions of transfers that ran into conflicts at the same time are shown one after the other */
let conflictQueue: Promise<unknown> = Promise.resolve()

export function askConflicts(conflicts: TransferConflict[], target: string): Promise<Record<string, ConflictDecision> | null> {
  const ask = (): Promise<Record<string, ConflictDecision> | null> =>
    new Promise((resolve) => {
      useDialogs.setState({
        conflict: {
          conflicts,
          target,
          resolve: (decisions) => {
            useDialogs.setState({ conflict: null })
            resolve(decisions)
          }
        }
      })
    })
  const answer = conflictQueue.then(ask)
  conflictQueue = answer
  return answer
}

export function askPermissions(req: Omit<PermissionsRequest, 'resolve'>): Promise<{ mode: number; recursive: boolean } | null> {
  return new Promise((resolve) => {
    useDialogs.setState({
      permissions: {
        ...req,
        resolve: (choice) => {
          useDialogs.setState({ permissions: null })
          resolve(choice)
        }
      }
    })
  })
}

export function askSync(req: Omit<SyncRequest, 'resolve'>): Promise<SyncItem[] | null> {
  return new Promise((resolve) => {
    useDialogs.setState({
      sync: {
        ...req,
        resolve: (items) => {
          useDialogs.setState({ sync: null })
          resolve(items)
        }
      }
    })
  })
}

export function confirmDialog(req: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    queue.push({ kind: 'confirm', req, resolve })
    showNext()
  })
}

export function textDialog(req: TextRequest): Promise<string | null> {
  return new Promise((resolve) => {
    queue.push({ kind: 'text', req, resolve })
    showNext()
  })
}

/** Whether a modal dialog is open (shortcuts are ignored then). Logins are shown in their tab and do not count. */
export function anyModalOpen(): boolean {
  const s = useDialogs.getState()
  return !!(
    s.pending ||
    s.sshPrompts.some((p) => !isLoginPrompt(p)) ||
    useVault.getState().prompts.length ||
    useVault.getState().form ||
    s.sessionEditor ||
    s.settingsOpen ||
    s.paletteOpen ||
    s.connectAs ||
    s.actionsManager ||
    s.runAction ||
    s.sessionImport ||
    s.conflict ||
    s.permissions ||
    s.sync ||
    s.serialDialog
  )
}
