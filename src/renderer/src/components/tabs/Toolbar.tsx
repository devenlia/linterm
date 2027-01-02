import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Columns2, Ellipsis, FolderTree, Keyboard, KeyRound, Maximize2, PanelLeftOpen, Plus, RadioTower, Rows2, Settings2, SquareTerminal, Zap } from 'lucide-react'
import type { SplitDirection } from '@shared/layout'
import { collapsesButtons } from '@shared/tabStrip'
import { enterFullscreen, fullScreenShortcut } from '@/lib/fullscreen'
import { provides } from '@/lib/provides'
import { sendCtrlAltDel, sendSavedPassword } from '@/lib/sessionActions'
import { paletteShortcut } from '@/lib/shortcuts'
import { setTopBarArea, useTabsInTopBar, useTopBar } from '@/lib/topBar'
import { focusPane } from '@/lib/terminals'
import { cn, shortcutLabel } from '@/lib/util'
import { usePasswordPrompts } from '@/stores/passwordPrompts'
import { useBlocked } from '@/stores/policy'
import { useActions } from '@/stores/actions'
import { useDialogs } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { canBroadcast, useBroadcast } from '@/stores/broadcast'
import { activeConn, activeIsFiles, activeTermId, isDesktop, termTitle, useTabs, type SplitTarget } from '@/stores/tabs'
import { IconButton, menuContentClass, menuItemClass, menuSeparatorClass, StatusDot } from '../ui'
import { SplitTargetItems } from '../terminal/SplitTargetItems'
import { WindowControls, WindowsControlsSpacer } from '../WindowControls'
import { t } from '@shared/i18n'

/** Top bar: button for the sidebar, tabs or the name of the active one (see useTabsInTopBar), actions */
export function Toolbar() {
  const sidebarVisible = useSettings((s) => s.settings.sidebarVisible)
  const update = useSettings((s) => s.update)
  const hasTerms = useTabs((s) => s.layout !== null)
  const conn = useTabs((s) => activeConn(s))
  const title = useTabs((s) => {
    const id = s.activeGroupId ? s.groups[s.activeGroupId]?.active : undefined
    return id && s.terms[id] ? termTitle(id, s) : ''
  })

  const tabsInBar = useTabsInTopBar()

  return (
    <div className={cn('drag flex h-11 shrink-0 items-center', tabsInBar ? 'bg-strip' : 'gap-1 border-b border-line bg-window pr-2 pl-2')} data-testid="toolbar">
      {!sidebarVisible && (
        <div className={cn('flex shrink-0 items-center gap-1', tabsInBar ? 'pl-3.5' : 'pl-1.5')}>
          <WindowControls />
          <IconButton label={t('Show sidebar')} shortcut={shortcutLabel('B')} onClick={() => update({ sidebarVisible: true })}>
            <PanelLeftOpen size={16} />
          </IconButton>
        </div>
      )}

      {tabsInBar ? (
        <>
          {/* The key keeps React from reusing this element, which contains the tabs of the groups, for the title */}
          <div key="tabs" ref={setTopBarArea} className="relative h-full min-w-0 flex-1" data-testid="top-bar-tabs" />
          <ButtonBlock>
            <SessionActions />
            <ViewButtons />
          </ButtonBlock>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-1 items-center justify-center gap-2 px-2 text-[13px]" data-testid="active-title">
            {title && (
              <>
                <StatusDot status={conn?.status} />
                <span className="truncate font-medium">{title}</span>
              </>
            )}
          </div>
          <SessionActions />
          <div className="flex shrink-0 items-center gap-0.5">
            {provides('localTerminal') && (
              <IconButton label={t('Local terminal')} shortcut={shortcutLabel('L')} onClick={() => useTabs.getState().openLocal()} data-testid="open-local">
                <SquareTerminal size={16} />
              </IconButton>
            )}
            <IconButton label={t('New connection')} shortcut={paletteShortcut()} onClick={() => useDialogs.getState().setPaletteOpen(true)} data-testid="quick-connect">
              <Plus size={16} />
            </IconButton>
            {hasTerms && (
              <>
                <div className="mx-1 h-4 w-px bg-line" />
                <ViewButtons />
              </>
            )}
          </div>
        </>
      )}
      <WindowsControlsSpacer />
    </div>
  )
}

/** Splitting, files and full screen, for the active tab */
function ViewButtons() {
  const sftpOpen = useTabs((s) => s.sftpOpen)
  const conn = useTabs((s) => activeConn(s))
  const isFiles = useTabs((s) => activeIsFiles(s))
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <SplitButton direction="horizontal" />
      <SplitButton direction="vertical" />
      <BroadcastButton />
      <IconButton
        label={t('Files (SFTP)')}
        shortcut={shortcutLabel('O')}
        active={sftpOpen}
        disabled={conn?.kind !== 'ssh' || isFiles}
        onClick={() => useTabs.getState().toggleSftp()}
        data-testid="toggle-sftp"
      >
        <FolderTree size={16} />
      </IconButton>
      <IconButton label={t('Full screen')} shortcut={fullScreenShortcut()} onClick={() => void enterFullscreen()} data-testid="enter-fullscreen">
        <Maximize2 size={16} />
      </IconButton>
    </div>
  )
}

/**
 * The buttons next to the tabs, as a raised block: they belong to the window and not to the group below them. While
 * they would leave too little space for the tabs, a single button shows them.
 */
function ButtonBlock({ children }: { children: ReactNode }) {
  const tabsLeft = useTopBar((s) => s.lastGroupLeft)
  const outerRef = useRef<HTMLDivElement>(null)
  const blockRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ right: Infinity, width: 0 })
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const outer = outerRef.current
    const block = blockRef.current
    if (!outer || !block) return
    const measure = (): void => {
      const next = { right: outer.getBoundingClientRect().right, width: block.offsetWidth }
      setSize((s) => (s.right === next.right && s.width === next.width ? s : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(block)
    if (outer.parentElement) observer.observe(outer.parentElement)
    return () => observer.disconnect()
  }, [])
  const collapsed = collapsesButtons(size.right, size.width, tabsLeft)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent): void => {
      if (!(e.target instanceof Node && blockRef.current?.contains(e.target))) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  return (
    <div ref={outerRef} className={cn('relative ml-3 flex h-full shrink-0 justify-end', collapsed && 'w-11')}>
      {collapsed && (
        <div className={cn(blockClass, 'w-full justify-center')}>
          <IconButton label={t('More buttons')} aria-expanded={open} onClick={() => setOpen(true)} data-testid="toolbar-more">
            <Ellipsis size={16} />
          </IconButton>
        </div>
      )}
      <div
        ref={blockRef}
        className={cn(blockClass, 'px-2', collapsed && 'absolute top-0 right-0 z-30', collapsed && !open && 'invisible')}
        // A button that opens a menu keeps the block, because the menu is placed at the button
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest('button:not([aria-haspopup])')) setOpen(false)
        }}
        data-testid="toolbar-buttons"
      >
        {children}
      </div>
    </div>
  )
}

const blockClass = 'flex h-full shrink-0 items-center rounded-bl-xl border-b border-l border-line-strong bg-elevated'

/** Actions for the session of the active tab (SSH: send saved password, RDP and VNC: Ctrl+Alt+Del) */
function SessionActions() {
  const conn = useTabs((s) => activeConn(s))
  const termId = useTabs((s) => (s.activeGroupId ? s.groups[s.activeGroupId]?.active : undefined))
  const prompt = usePasswordPrompts((s) => !!termId && s.panes.has(termId))
  const ready = conn?.status === 'ready'
  const isFiles = useTabs((s) => activeIsFiles(s))
  // SFTP sessions run no commands; file tabs of SSH sessions have no prompt that asks for a password
  if (!conn || (conn.kind !== 'ssh' && !isDesktop(conn)) || conn.filesOnly) return null
  if (conn.kind === 'ssh' && !provides('actions') && !provides('savedPasswords')) return null

  return (
    <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('Session actions')} data-testid="session-actions">
      {conn.kind === 'ssh' && termId && provides('actions') && <ActionsButton termId={termId} />}
      {conn.kind === 'ssh' && (isFiles || !provides('savedPasswords')) ? null : conn.kind === 'ssh' ? (
        <IconButton
          label={prompt ? t('Send saved password to the password prompt') : t('Send saved password')}
          shortcut={shortcutLabel('S')}
          disabled={!ready}
          onClick={() => void sendSavedPassword()}
          className={cn(prompt && ready && 'bg-accent/15! text-accent!')}
          data-prompt={prompt && ready ? 'true' : 'false'}
          data-testid="send-password"
        >
          <KeyRound size={16} />
        </IconButton>
      ) : (
        <IconButton
          label={t('Send Ctrl+Alt+Del')}
          shortcut={conn.kind === 'rdp' ? t('Ctrl+Alt+End') : undefined}
          disabled={!ready}
          onClick={sendCtrlAltDel}
          data-testid="send-ctrl-alt-del"
        >
          <Keyboard size={16} />
        </IconButton>
      )}
      <div className="mx-1 h-4 w-px bg-line" />
    </div>
  )
}

/** Lists the actions and runs the selected one on the session of the active tab */
function ActionsButton({ termId }: { termId: string }) {
  const actions = useActions((s) => s.actions)
  const blocked = useBlocked('actions')
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton label={t('Actions')} disabled={blocked} data-testid="toolbar-actions">
          <Zap size={16} />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={cn(menuContentClass, 'max-h-[60vh] min-w-56 overflow-y-auto')}>
          <DropdownMenu.Label className="px-2 pt-1 pb-0.5 text-[11px] text-fg-3">{t('Run action')}</DropdownMenu.Label>
          {actions.map((a) => (
            <DropdownMenu.Item
              key={a.id}
              className={menuItemClass}
              onSelect={() => useDialogs.getState().setRunAction({ actionId: a.id, target: { kind: 'term', termId } })}
              data-testid={`toolbar-run-action-${a.name}`}
            >
              <Zap size={14} /> <span className="truncate">{a.name || t('Untitled')}</span>
            </DropdownMenu.Item>
          ))}
          {actions.length === 0 && (
            <DropdownMenu.Item className={menuItemClass} disabled>
              {t('No actions')}
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator className={menuSeparatorClass} />
          <DropdownMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().openActionsManager()} data-testid="toolbar-manage-actions">
            <Settings2 size={14} /> {t('Manage actions …')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** Sends input to all terminals of a split view; only shown while there are several */
function BroadcastButton() {
  const available = useTabs((s) => canBroadcast(s))
  const on = useBroadcast((s) => s.on)
  if (!available) return null
  return (
    <IconButton
      label={on ? t('Stop sending input to all terminals') : t('Send input to all terminals')}
      active={on}
      onClick={() => {
        useBroadcast.getState().setOn(!on)
        const id = activeTermId()
        if (id) focusPane(id)
      }}
      data-testid="toggle-broadcast"
    >
      <RadioTower size={16} />
    </IconButton>
  )
}

/** Teilen-Knopf mit Auswahl, womit die neue Gruppe gefüllt wird. */
function SplitButton({ direction }: { direction: SplitDirection }) {
  const horizontal = direction === 'horizontal'
  const split = (target: SplitTarget): void => useTabs.getState().split(direction, target)
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton
          label={horizontal ? t('Split right') : t('Split down')}
          shortcut={shortcutLabel(horizontal ? 'D' : 'E')}
          data-testid={horizontal ? 'split-right' : 'split-down'}
        >
          {horizontal ? <Columns2 size={16} /> : <Rows2 size={16} />}
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass}>
          <SplitTargetItems Item={DropdownMenu.Item} split={split} direction={direction} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
