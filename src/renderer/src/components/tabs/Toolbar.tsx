import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Columns2, FolderTree, Keyboard, KeyRound, PanelLeftOpen, Plus, Rows2, SquareTerminal } from 'lucide-react'
import type { SplitDirection } from '@shared/layout'
import { sendCtrlAltDel, sendSavedPassword } from '@/lib/sessionActions'
import { cn, shortcutLabel } from '@/lib/util'
import { usePasswordPrompts } from '@/stores/passwordPrompts'
import { useDialogs } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { activeConn, termTitle, useTabs, type SplitTarget } from '@/stores/tabs'
import { IconButton, menuContentClass, StatusDot } from '../ui'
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
        <IconButton label={t('Local terminal')} shortcut={shortcutLabel('L')} onClick={() => useTabs.getState().openLocal()} data-testid="open-local">
          <SquareTerminal size={16} />
        </IconButton>
        <IconButton label={t('New connection')} shortcut={shortcutLabel('T')} onClick={() => useDialogs.getState().setPaletteOpen(true)} data-testid="quick-connect">
          <Plus size={16} />
        </IconButton>
        {hasTerms && (
          <>
            <div className="mx-1 h-4 w-px bg-line" />
            <SplitButton direction="horizontal" />
            <SplitButton direction="vertical" />
            <IconButton
              label={t('Files (SFTP)')}
              shortcut={shortcutLabel('O')}
              active={sftpOpen}
              disabled={conn?.kind !== 'ssh'}
              onClick={() => useTabs.getState().toggleSftp()}
              data-testid="toggle-sftp"
            >
              <FolderTree size={16} />
            </IconButton>
          </>
        )}
      </div>
      <WindowsControlsSpacer />
    </div>
  )
}

/** Actions for the session of the active tab (SSH: send saved password, RDP: Ctrl+Alt+Del) */
function SessionActions() {
  const conn = useTabs((s) => activeConn(s))
  const termId = useTabs((s) => (s.activeGroupId ? s.groups[s.activeGroupId]?.active : undefined))
  const prompt = usePasswordPrompts((s) => !!termId && s.panes.has(termId))
  const ready = conn?.status === 'ready'
  if (conn?.kind !== 'ssh' && conn?.kind !== 'rdp') return null

  return (
    <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label={t('Session actions')} data-testid="session-actions">
      {conn.kind === 'ssh' ? (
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
          shortcut={t('Ctrl+Alt+End')}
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
