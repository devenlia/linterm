import { useShared } from './stores/shared'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isRedoInTextField, matchShortcut, type ShortcutAction } from '@/lib/shortcuts'
import { provides } from '@/lib/provides'
import { exitFullscreen, toggleFullscreen, useFullscreen } from '@/lib/fullscreen'
import { sendSavedPassword } from '@/lib/sessionActions'
import { animateWidth, motionAllowed } from '@/lib/motion'
import { holdFit, setShortcutFilter, zoomTerminals } from '@/lib/terminals'
import { api } from '@/lib/util'
import { anyModalOpen, confirmDialog, useDialogs } from '@/stores/dialogs'
import { useActions } from '@/stores/actions'
import { useSessions } from '@/stores/sessions'
import { useLocalShells } from '@/stores/localShells'
import { usePolicy } from '@/stores/policy'
import { useWorkspace } from '@/stores/workspace'
import { flushSettings, useLocale, useSettings } from '@/stores/settings'
import { startTabRestore } from '@/lib/restoreTabs'
import { useUpdateCheck } from '@/lib/updates'
import { activeConn, activeGroup, activeIsFiles, activeTermId, allTermIds, isLive, useTabs } from '@/stores/tabs'
import { CommandPalette } from './components/dialogs/CommandPalette'
import { ConnectAsDialog } from './components/dialogs/ConnectAsDialog'
import { SessionImportDialog } from './components/dialogs/SessionImportDialog'
import { ConflictDialog } from './components/files/ConflictDialog'
import { PermissionsDialog } from './components/files/PermissionsDialog'
import { SyncDialog } from './components/files/SyncDialog'
import { PendingDialog } from './components/dialogs/PendingDialog'
import { RunActionDialog } from './components/dialogs/RunActionDialog'
import { SessionEditor } from './components/dialogs/SessionEditor'
import { SerialDialog } from './components/dialogs/SerialDialog'
import { SshPromptDialog } from './components/dialogs/SshPromptDialog'
import { MasterPasswordDialog } from './components/dialogs/MasterPasswordDialog'
import { Sidebar } from './components/sidebar/Sidebar'
import { Toolbar } from './components/tabs/Toolbar'
import { Workspace } from './components/terminal/Workspace'
import { FullscreenBar } from './components/FullscreenBar'
import { StatusBar } from './components/StatusBar'
import { Toasts } from './components/Toasts'
import { t } from '@shared/i18n'

// The largest dialogs (the actions manager contains the script editor) are not part of the start of the app.
// They are loaded once it is idle, so they still open at once.
const loadActionsDialog = () => import('./components/dialogs/ActionsDialog')
const loadSettingsDialog = () => import('./components/dialogs/SettingsDialog')
const ActionsDialog = lazy(async () => ({ default: (await loadActionsDialog()).ActionsDialog }))
const SettingsDialog = lazy(async () => ({ default: (await loadSettingsDialog()).SettingsDialog }))

async function loadFonts(): Promise<void> {
  try {
    await Promise.race([
      Promise.all([document.fonts.load('400 14px "JetBrains Mono"'), document.fonts.load('700 14px "JetBrains Mono"')]),
      new Promise((r) => setTimeout(r, 1500))
    ])
  } catch {
    /* Fallback-Schrift */
  }
}

function runShortcut(action: ShortcutAction): void {
  const tabs = useTabs.getState()
  const dialogs = useDialogs.getState()
  const termId = activeTermId()
  if (typeof action === 'object') {
    // Strg+⇧+1…9: n-ter Tab der aktiven Gruppe
    const t = activeGroup()?.tabs[action.tabIndex]
    if (t) tabs.activate(t)
    return
  }
  switch (action) {
    case 'palette':
      dialogs.setPaletteOpen(true)
      break
    case 'newSession':
      if (provides('personalSessions')) dialogs.openSessionEditor({ mode: 'create', parentId: null })
      break
    case 'localTerminal':
      if (provides('localTerminal')) tabs.openLocal()
      break
    case 'closeActive':
      tabs.closeActive()
      break
    case 'reopenTab':
      tabs.reopenClosed()
      break
    case 'splitRight':
      if (termId) tabs.split('horizontal')
      break
    case 'splitDown':
      if (termId) tabs.split('vertical')
      break
    case 'search':
      if (termId && !activeIsFiles()) dialogs.setSearchPane(dialogs.searchPaneId === termId ? null : termId)
      break
    case 'toggleSidebar': {
      const s = useSettings.getState()
      s.update({ sidebarVisible: !s.settings.sidebarVisible })
      break
    }
    case 'toggleSftp':
      if (activeConn()?.kind === 'ssh' && !activeIsFiles()) tabs.toggleSftp()
      break
    case 'sendPassword':
      if (provides('savedPasswords')) void sendSavedPassword()
      break
    case 'settings':
      dialogs.setSettingsOpen(true)
      break
    case 'nextTab':
      tabs.cycleTab(1)
      break
    case 'prevTab':
      tabs.cycleTab(-1)
      break
    case 'nextPane':
      tabs.cycleGroup(1)
      break
    case 'prevPane':
      tabs.cycleGroup(-1)
      break
    case 'zoomIn':
      zoomTerminals(1)
      break
    case 'zoomOut':
      zoomTerminals(-1)
      break
    case 'zoomReset':
      zoomTerminals(0)
      break
    case 'fullscreen':
      // Only with open sessions; leaving always works
      if (tabs.layout || useFullscreen.getState().on) toggleFullscreen()
      break
  }
}

setShortcutFilter((e) => matchShortcut(e) !== null)

function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const action = matchShortcut(e)
      if (!action || isRedoInTextField(action, e)) return
      e.preventDefault()
      e.stopPropagation()
      // Holding a zoom key keeps zooming; other shortcuts run once
      if (e.repeat && !(typeof action === 'string' && action.startsWith('zoom'))) return
      if (anyModalOpen()) {
        const dialogs = useDialogs.getState()
        if (action === 'palette' && dialogs.paletteOpen) dialogs.setPaletteOpen(false)
        // In the action manager the shortcut switches the editor to full screen instead
        if (action === 'fullscreen' && dialogs.actionsManager && !dialogs.pending) dialogs.setActionsFullscreen(!dialogs.actionsFullscreen)
        return
      }
      runShortcut(action)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}

/** Fragt vor dem Schließen des Fensters, wenn Verbindungen aktiv sind. */
function useCloseGuard(): void {
  useEffect(() => {
    let allowClose = false
    let asking = false
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      // A setting changed right before closing is sent now instead of after the short delay
      void flushSettings()
      if (allowClose || !useSettings.getState().settings.confirmQuit) return
      const live = allTermIds().filter((id) => isLive(id)).length
      if (live === 0) return
      e.preventDefault()
      e.returnValue = ''
      if (asking) return
      asking = true
      void confirmDialog({
        title: t('Quit LinTerm?'),
        message: live === 1 ? t('One connection is still active and will be closed.') : t('{count} connections are still active and will be closed.', { count: live }),
        confirmLabel: t('Quit'),
        danger: true,
        setting: 'confirmQuit'
      }).then((ok) => {
        asking = false
        if (ok) {
          allowClose = true
          api.window.close()
        }
      })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])
}

/** Slides the sidebar in and out. The terminals keep their size meanwhile and are fitted once at the end. */
function SidebarSlot({ visible, hidden }: { visible: boolean; hidden: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [target, setTarget] = useState(visible)
  const [moving, setMoving] = useState(false)
  if (target !== visible) {
    setTarget(visible)
    setMoving(!hidden && motionAllowed())
  }

  useLayoutEffect(() => {
    const el = ref.current
    if (!moving || !el) return
    const width = el.firstElementChild?.getBoundingClientRect().width ?? 0
    const releaseFit = holdFit()
    const animation = animateWidth(el, visible ? 0 : width, visible ? width : 0)
    animation.onfinish = () => setMoving(false)
    return () => {
      animation.cancel()
      releaseFit()
    }
  }, [moving, visible])

  if (!visible && !moving) return null
  return (
    <div ref={ref} inert={!visible} className={hidden ? 'hidden' : moving ? 'flex shrink-0 justify-end overflow-hidden' : 'contents'}>
      <Sidebar />
    </div>
  )
}

export function App() {
  const [ready, setReady] = useState(false)
  const [startUnlockDone, setStartUnlockDone] = useState(false)
  const sidebarVisible = useSettings((s) => s.settings.sidebarVisible)
  const locale = useLocale()
  const fullscreen = useFullscreen((s) => s.on)
  const hasTerms = useTabs((s) => s.layout !== null)

  // Full screen ends with the last session
  useEffect(() => {
    if (fullscreen && !hasTerms) void exitFullscreen()
  }, [fullscreen, hasTerms])

  useEffect(() => {
    // Not awaited: detecting WSL distributions can take a moment and is only needed for the shell menus
    void useLocalShells.getState().refresh()
    void Promise.all([useSettings.getState().load(), usePolicy.getState().load(), useSessions.getState().load(), useShared.getState().load(), useActions.getState().load(), useWorkspace.getState().load(), loadFonts()]).finally(() => {
      startTabRestore()
      setReady(true)
    })
  }, [])

  // The settings and the window are ready before the master password is requested
  useEffect(() => {
    if (ready) void api.vault.unlockAtStart().finally(() => setStartUnlockDone(true))
  }, [ready])

  useEffect(() => {
    if (!ready) return
    // A failed load is repeated and reported when the dialog is opened
    const id = requestIdleCallback(() => void Promise.allSettled([loadSettingsDialog(), loadActionsDialog()]))
    return () => cancelIdleCallback(id)
  }, [ready])

  useGlobalShortcuts()
  useCloseGuard()
  // The question about update checks follows after the master password, so two dialogs never overlap
  useUpdateCheck(ready && startUnlockDone)

  if (!ready) return <div className="h-full bg-window" />

  return (
    <Tooltip.Provider delayDuration={500} skipDelayDuration={200}>
      {/* Sprachwechsel: alles außer dem Einstellungsdialog neu aufbauen (Terminals bleiben erhalten) */}
      <Fragment key={locale}>
        {/* Full screen only hides the controls, so the sidebar and status bar keep their state */}
        <div className="flex h-full" data-fullscreen={fullscreen ? 'true' : undefined}>
          <SidebarSlot visible={sidebarVisible} hidden={fullscreen} />
          <div className="flex min-w-0 flex-1 flex-col bg-content">
            <div className={fullscreen ? 'hidden' : 'contents'}>
              <Toolbar />
            </div>
            <Workspace />
            <div className={fullscreen ? 'hidden' : 'contents'}>
              <StatusBar />
            </div>
          </div>
        </div>
        {fullscreen && <FullscreenBar />}
        <SessionEditor />
        <ConnectAsDialog />
        <SessionImportDialog />
        <CommandPalette />
        <Suspense>
          <ActionsDialog />
        </Suspense>
        <RunActionDialog />
        <SshPromptDialog />
        <SerialDialog />
        <MasterPasswordDialog />
        <ConflictDialog />
        <PermissionsDialog />
        <SyncDialog />
        <PendingDialog />
        <Toasts />
      </Fragment>
      <Suspense>
        <SettingsDialog />
      </Suspense>
    </Tooltip.Provider>
  )
}
