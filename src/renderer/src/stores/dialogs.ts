import { create } from 'zustand'
import type { SplitDirection } from '@shared/layout'
import type { SettingsPageId } from '@shared/settingsIndex'
import { isLoginPrompt } from '@shared/loginPrompts'
import type { PromptEvent, PromptResponse, TreeNode } from '@shared/types'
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

export type SettingsTab = SettingsPageId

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

export type SessionEditorTarget =
  | { mode: 'create'; parentId: string | null; prefill?: Partial<{ host: string; port: number; username: string }> }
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

  openSessionEditor(target: SessionEditorTarget): void
  closeSessionEditor(): void
  setSettingsOpen(open: boolean, tab?: SettingsTab): void
  setConnectAs(sessionId: string | null): void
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

  openSessionEditor: (target) => set({ sessionEditor: target, paletteOpen: false }),
  closeSessionEditor: () => set({ sessionEditor: null }),
  setSettingsOpen: (open, tab) => set((s) => ({ settingsOpen: open, paletteOpen: false, settingsTab: tab ?? s.settingsTab })),
  setPaletteOpen: (open, split) => set({ paletteOpen: open, paletteSplit: open ? (split ?? null) : null }),
  setConnectAs: (sessionId) => set({ connectAs: sessionId, paletteOpen: false }),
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
    s.sessionImport
  )
}
