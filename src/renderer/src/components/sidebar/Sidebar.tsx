import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { TreeApi } from 'react-arborist'
import { FolderPlus, PanelLeftClose, Plus, Search, Settings as SettingsIcon, ShieldAlert, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { TreeNode } from '@shared/types'
import { startHorizontalDrag } from '@/lib/hooks'
import { api, shortcutLabel } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { IconButton, menuContentClass, menuItemClass, Tip } from '../ui'
import { WindowControls } from '../WindowControls'
import { editWhenReady, SessionTree } from './SessionTree'

export function Sidebar() {
  const width = useSettings((s) => s.settings.sidebarWidth)
  const update = useSettings((s) => s.update)
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const treeRef = useRef<TreeApi<TreeNode> | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [keyringOk, setKeyringOk] = useState(true)

  useEffect(() => {
    void api.secrets.info().then((i) => setKeyringOk(i.available))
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
        <span className="flex-1 truncate text-[13px] font-semibold text-fg-2">{api.platform === 'darwin' ? '' : 'Sessions'}</span>
        <IconButton label="Seitenleiste ausblenden" shortcut={shortcutLabel('B')} onClick={() => update({ sidebarVisible: false })}>
          <PanelLeftClose size={16} />
        </IconButton>
      </div>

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
            placeholder="Suchen"
            spellCheck={false}
            data-testid="session-search"
            className="h-7 w-full rounded-md bg-active pr-6 pl-7 text-[13px] placeholder:text-fg-3 focus:bg-input focus:shadow-[var(--focus-ring)]"
          />
          {search && (
            <button
              type="button"
              aria-label="Suche leeren"
              onClick={() => setSearch('')}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full p-0.5 text-fg-3 hover:text-fg"
            >
              <X size={12} />
            </button>
          )}
        </div>
        <DropdownMenu.Root>
          <Tip label="Neu …">
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Neu"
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
                <Plus size={14} /> Neue Session …
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItemClass} data-testid="new-folder" onSelect={newFolder}>
                <FolderPlus size={14} /> Neuer Ordner
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <SessionTree search={search} treeRef={treeRef} />

      <div className="flex h-10 shrink-0 items-center gap-1 border-t border-line px-2">
        <IconButton label="Einstellungen" shortcut={api.platform === 'darwin' ? '⌘,' : 'Strg+,'} onClick={() => useDialogs.getState().setSettingsOpen(true)}>
          <SettingsIcon size={15} />
        </IconButton>
        {!keyringOk && (
          <Tip label="Kein Schlüsselbund gefunden – Passwörter können nicht gespeichert werden">
            <span className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-warning">
              <ShieldAlert size={14} /> Kein Schlüsselbund
            </span>
          </Tip>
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
