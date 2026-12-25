import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { TreeApi } from 'react-arborist'
import { Ellipsis, FileInput, FileOutput, FolderPlus, Laptop, PanelLeftClose, Plus, Search, Settings as SettingsIcon, LockKeyholeOpen, SquareTerminal, X, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { TreeNode } from '@shared/types'
import { startHorizontalDrag } from '@/lib/hooks'
import { provides } from '@/lib/provides'
import { restoreFocusAfterDialog } from '@/lib/focus'
import logo from '@/assets/logo.png'
import { api, shortcutLabel } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { activeConn, activeIsFiles, useTabs } from '@/stores/tabs'
import { useBlocked } from '@/stores/policy'
import { useVault } from '@/stores/vault'
import { IconButton, menuContentClass, menuItemClass, menuSeparatorClass, Segmented, Tip } from '../ui'
import { LocalShellSubmenu } from '../LocalShellSubmenu'
import { SftpPanel } from '../sftp/SftpPanel'
import { WindowControls } from '../WindowControls'
import { SerialPortSubmenu } from '../SerialPortSubmenu'
import { SerialPortEntries } from './SerialPortEntries'
import { LocalTerminalMenuItems } from './LocalTerminalMenuItems'
import { editWhenReady, SessionTree } from './SessionTree'
import { exportSessions, importSessions } from '../dialogs/SessionImportDialog'
import { t } from '@shared/i18n'

export function Sidebar() {
  const width = useSettings((s) => s.settings.sidebarWidth)
  const update = useSettings((s) => s.update)
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const treeRef = useRef<TreeApi<TreeNode> | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const vaultUnlocked = useVault((s) => s.status?.state === 'unlocked')
  const exportBlocked = useBlocked('sessionExport')
  const sftpInSidebar = useSettings((s) => s.settings.sftpPosition === 'sidebar')
  const showFiles = useTabs((s) => s.sftpOpen) && sftpInSidebar

  useEffect(() => {
    void useVault.getState().refresh()
  }, [])

  const newFolder = (): void => {
    editWhenReady(treeRef, useSessions.getState().addFolder(null))
  }

  return (
    <aside
      className="relative flex shrink-0 flex-col border-r border-line bg-sidebar"
      style={{ width: liveWidth ?? width }}
      data-testid="sidebar"
    >
      <div className="drag flex h-11 shrink-0 items-center gap-1 pr-2 pl-3.5">
        <WindowControls />
        <span className="flex flex-1 items-center gap-1.5 truncate font-mono text-[13px] font-bold tracking-tight text-fg" data-testid="wordmark">
          <img src={logo} alt="" width={18} height={18} className="shrink-0 select-none" draggable={false} />
          <span>
            Lin<span className="text-accent">Term</span>
          </span>
        </span>
        <IconButton label={t('Hide sidebar')} shortcut={shortcutLabel('B')} onClick={() => update({ sidebarVisible: false })}>
          <PanelLeftClose size={16} />
        </IconButton>
      </div>

      {sftpInSidebar && (
        <div className="shrink-0 px-3 pb-2">
          <Segmented<'sessions' | 'files'>
            className="flex w-full"
            value={showFiles ? 'files' : 'sessions'}
            onChange={(v) => useTabs.getState().toggleSftp(v === 'files')}
            options={[
              { value: 'sessions', label: <span data-testid="sidebar-view-sessions">{t('Sessions')}</span> },
              { value: 'files', label: <span data-testid="sidebar-view-files">{t('Files')}</span> }
            ]}
          />
        </div>
      )}

      {showFiles ? (
        <SidebarFiles />
      ) : (
        <>
          <div className="flex items-center gap-1.5 px-3 pb-2">
            <div className="relative flex-1">
              <Search size={13} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-fg-3" />
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearch('')
                    searchRef.current?.blur()
                  }
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    const first = treeRef.current?.visibleNodes[0]
                    if (first) {
                      treeRef.current?.focus(first)
                      first.select()
                    }
                  }
                }}
                placeholder={t('Search')}
                spellCheck={false}
                data-testid="session-search"
                className="h-7 w-full rounded-md bg-active pr-6 pl-7 text-[13px] placeholder:text-fg-3 focus:bg-input focus:shadow-[var(--focus-ring)]"
              />
              {search && (
                <button
                  type="button"
                  aria-label={t('Clear search')}
                  onClick={() => setSearch('')}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full p-0.5 text-fg-3 hover:text-fg"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            {provides('personalSessions') && (
              <DropdownMenu.Root>
                <Tip label={t('New …')}>
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      aria-label={t('New')}
                      data-testid="new-menu"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-active"
                    >
                      <Plus size={16} />
                    </button>
                  </DropdownMenu.Trigger>
                </Tip>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass} onCloseAutoFocus={(e) => e.preventDefault()}>
                    <DropdownMenu.Item
                      className={menuItemClass}
                      data-testid="new-session"
                      onSelect={() => useDialogs.getState().openSessionEditor({ mode: 'create', parentId: null })}
                    >
                      <Plus size={14} /> {t('New session …')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className={menuItemClass} data-testid="new-folder" onSelect={newFolder}>
                      <FolderPlus size={14} /> {t('New folder')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className={menuSeparatorClass} />
                    {provides('localTerminal') && (
                      <>
                        <DropdownMenu.Item className={menuItemClass} data-testid="new-local" onSelect={() => useTabs.getState().openLocal()}>
                          <SquareTerminal size={14} /> {t('Local terminal')}
                        </DropdownMenu.Item>
                        <LocalShellSubmenu onSelect={(shell) => useTabs.getState().openLocal(undefined, shell)} />
                      </>
                    )}
                    <SerialPortSubmenu />
                    {provides('actions') && (
                      <DropdownMenu.Item className={menuItemClass} data-testid="open-actions" onSelect={() => useDialogs.getState().openActionsManager()}>
                        <Zap size={14} /> {t('Manage actions …')}
                      </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Separator className={menuSeparatorClass} />
                    <DropdownMenu.Item className={menuItemClass} data-testid="import-sessions" onSelect={() => void importSessions(null)}>
                      <FileInput size={14} /> {t('Import sessions …')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className={menuItemClass} data-testid="import-ssh-config" onSelect={() => void importSessions(null, 'sshConfig')}>
                      <FileInput size={14} /> {t('Import from SSH configuration …')}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className={menuItemClass} disabled={exportBlocked} data-testid="export-sessions" onSelect={() => void exportSessions(null)}>
                      <FileOutput size={14} /> {t('Export all sessions …')}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
          </div>

          {provides('localTerminal') && <LocalTerminalEntry />}
          <SessionTree search={search} treeRef={treeRef} />
        </>
      )}

      <div className="flex h-10 shrink-0 items-center gap-1 border-t border-line px-2">
        <IconButton label={t('Settings')} shortcut={api.platform === 'darwin' ? '⌘,' : `${t('Ctrl')}+,`} onClick={() => useDialogs.getState().setSettingsOpen(true)}>
          <SettingsIcon size={15} />
        </IconButton>
        {vaultUnlocked && (
          <IconButton label={t('Lock saved passwords')} onClick={() => void api.vault.lock()} data-testid="vault-lock-sidebar">
            <LockKeyholeOpen size={15} />
          </IconButton>
        )}
      </div>

      {/* Breite ändern */}
      <div
        className="absolute top-0 -right-[3px] z-10 h-full w-[6px] cursor-col-resize"
        onPointerDown={(e) =>
          startHorizontalDrag(e, width, setLiveWidth, (w) => {
            setLiveWidth(null)
            update({ sidebarWidth: w })
          }, { min: 180, max: 600 })
        }
        onDoubleClick={() => update({ sidebarWidth: 260 })}
      />
    </aside>
  )
}

/** File browser of the active SSH connection, shown in the sidebar in place of the session list. */
function SidebarFiles() {
  const conn = useTabs((s) => activeConn(s))
  const isFiles = useTabs((s) => activeIsFiles(s))
  if (conn?.kind !== 'ssh' || isFiles) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-fg-3" data-testid="sidebar-files-empty">
        {isFiles ? t('The active tab shows the files of this session.') : t('Open an SSH session to browse its files.')}
      </div>
    )
  }
  return (
    <div className="flex min-h-0 flex-1 border-t border-line">
      <SftpPanel key={conn.id} connId={conn.id} />
    </div>
  )
}

/** React passes events from the menus (portals) up to the entry: keep clicks and Enter from also running `open`. */
const stopBubbling = {
  onClick: (e: { stopPropagation(): void }) => e.stopPropagation(),
  onKeyDown: (e: { stopPropagation(): void }) => e.stopPropagation()
}

/**
 * Lokales Terminal als feste „Standardverbindung“ über dem Session-Baum.
 * Click: switch to the most recent local terminal (or open one). Right click and the "…" button
 * open a menu to start another local terminal, with the default or another installed shell.
 */
function LocalTerminalEntry() {
  // Als Zeichenkette auswählen: ein neues Array bei jedem Aufruf würde endlos neu rendern
  const localKey = useTabs((s) =>
    Object.values(s.terms)
      .filter((t) => s.conns[t.connId]?.kind === 'local')
      .map((t) => t.id)
      .join(',')
  )
  const localTerms = localKey ? localKey.split(',') : []
  const activeIsLocal = useTabs((s) => {
    const g = s.activeGroupId ? s.groups[s.activeGroupId] : undefined
    const t = g ? s.terms[g.active] : undefined
    return !!t && s.conns[t.connId]?.kind === 'local'
  })
  const count = localTerms.length

  const open = (): void => {
    const tabs = useTabs.getState()
    const last = localTerms.at(-1)
    if (last && !activeIsLocal) tabs.activate(last)
    else tabs.openLocal()
  }

  return (
    <div className="shrink-0 px-2 pb-1.5">
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <div
            role="button"
            tabIndex={0}
            data-testid="sidebar-local"
            title={count ? t('Switch to the local terminal') : t('Open local terminal')}
            onClick={open}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                open()
              }
            }}
            className={
              'group flex h-7 cursor-default items-center gap-2 rounded-md pr-1 pl-2 text-[13px] outline-none select-none ' +
              'focus-visible:shadow-[var(--focus-ring)] ' +
              (activeIsLocal ? 'bg-selected' : 'hover:bg-hover')
            }
          >
            <span className="flex w-4 shrink-0 justify-center text-fg-2">
              <Laptop size={15} />
            </span>
            <span className="min-w-0 flex-1 truncate">{t('Local terminal')}</span>
            {count > 0 && <span className="text-[11px] text-fg-3 tabular-nums" data-testid="sidebar-local-count">{count}</span>}
            <DropdownMenu.Root>
              <Tip label={t('More options')}>
                <DropdownMenu.Trigger asChild>
                  <button
                    type="button"
                    aria-label={t('More options')}
                    data-testid="sidebar-local-menu"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="flex h-5 w-5 items-center justify-center rounded text-fg-3 reveal group-hover:opacity-100 group-focus-visible:opacity-100 hover:bg-active hover:text-fg focus-visible:opacity-100 data-[state=open]:bg-active data-[state=open]:opacity-100 data-[state=open]:text-fg"
                  >
                    <Ellipsis size={14} />
                  </button>
                </DropdownMenu.Trigger>
              </Tip>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="start" sideOffset={4} className={menuContentClass} onCloseAutoFocus={restoreFocusAfterDialog} {...stopBubbling}>
                  <LocalTerminalMenuItems Item={DropdownMenu.Item} Separator={DropdownMenu.Separator} />
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className={menuContentClass} data-testid="sidebar-local-context" onCloseAutoFocus={restoreFocusAfterDialog} {...stopBubbling}>
            <LocalTerminalMenuItems Item={ContextMenu.Item} Separator={ContextMenu.Separator} />
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <SerialPortEntries />
      <div className="mx-1 mt-1.5 h-px bg-line" />
    </div>
  )
}
