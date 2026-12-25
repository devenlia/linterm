import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Columns2, FolderTree, Keyboard, KeyRound, Maximize2, PanelLeftOpen, Plus, RadioTower, Rows2, Settings2, SquareTerminal, Zap } from 'lucide-react'
import type { SplitDirection } from '@shared/layout'
import { enterFullscreen, fullScreenShortcut } from '@/lib/fullscreen'
import { provides } from '@/lib/provides'
import { sendCtrlAltDel, sendSavedPassword } from '@/lib/sessionActions'
import { paletteShortcut } from '@/lib/shortcuts'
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

/** Schlanke obere Leiste: Seitenleiste, Name des aktiven Terminals, Aktionen. */
export function Toolbar() {
  const sidebarVisible = useSettings((s) => s.settings.sidebarVisible)
  const update = useSettings((s) => s.update)
  const hasTerms = useTabs((s) => s.layout !== null)
  const sftpOpen = useTabs((s) => s.sftpOpen)
  const conn = useTabs((s) => activeConn(s))
  const isFiles = useTabs((s) => activeIsFiles(s))
  const title = useTabs((s) => {
    const id = s.activeGroupId ? s.groups[s.activeGroupId]?.active : undefined
    return id && s.terms[id] ? termTitle(id, s) : ''
  })

  return (
    <div className="drag flex h-11 shrink-0 items-center gap-1 border-b border-line bg-window pr-2 pl-2">
      {!sidebarVisible && (
        <div className="flex shrink-0 items-center gap-1 pl-1.5">
          <WindowControls />
          <IconButton label={t('Show sidebar')} shortcut={shortcutLabel('B')} onClick={() => update({ sidebarVisible: true })}>
            <PanelLeftOpen size={16} />
          </IconButton>
        </div>
      )}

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
          </>
        )}
      </div>
      <WindowsControlsSpacer />
    </div>
  )
}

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
