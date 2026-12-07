import * as ContextMenu from '@radix-ui/react-context-menu'
import { Tree, type NodeApi, type NodeRendererProps, type TreeApi } from 'react-arborist'
<<<<<<< HEAD
import { ChevronRight, Columns2, Monitor, Folder, FolderInput, FolderOpen, FolderPlus, Pencil, Play, Plus, Copy, Trash2, TextCursorInput, PlugZap, UserRoundCog, FileInput, FileOutput, Users, Lock, CloudOff, RefreshCw, Settings2 } from 'lucide-react'
=======
import { ChevronRight, Columns2, Monitor, Folder, FolderInput, FolderOpen, FolderPlus, Pencil, Play, Plus, Copy, Trash2, TextCursorInput, PlugZap, UserRoundCog, FileInput, FileOutput } from 'lucide-react'
>>>>>>> origin/main
import { TouchBackend } from 'react-dnd-touch-backend'
import type { BackendFactory } from 'dnd-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { allSessions, findNode, isDescendant } from '@shared/tree'
import type { TreeNode } from '@shared/types'
import { useElementSize } from '@/lib/hooks'
import { cn, SESSION_COLOR_HEX } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { targetFolderFor, useSessions } from '@/stores/sessions'
import { userAtHost } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { Kbd, menuContentClass, menuDangerClass, menuItemClass, menuSeparatorClass, StatusDot } from '../ui'
import { ActionSubmenu } from '../ActionSubmenu'
import { exportSessions, importSessions } from '../dialogs/SessionImportDialog'
<<<<<<< HEAD
import { isReadOnlyShared, sharedViewFor, useCombinedTree, useShared } from '@/stores/shared'
import { isSharedId, parseSharedId } from '@shared/sharedSessions'
import { api } from '@/lib/util'
=======
>>>>>>> origin/main
import { t } from '@shared/i18n'

const ROW_HEIGHT = 28

/**
 * Drag & Drop über normale Mausereignisse statt HTML5-DnD.
 * HTML5-DnD ist unter Wayland (Electron/Chromium) unzuverlässig.
 */
const pointerDnd: BackendFactory = (manager, context, options) =>
  TouchBackend(manager, context, { ...(options as object), enableMouseEvents: true, touchSlop: 4, ignoreContextMenu: true })

/** Alle Ordner als flache Liste (für „Verschieben nach …“). */
function flatFolders(tree: readonly TreeNode[], depth = 0): { id: string; name: string; depth: number }[] {
  const out: { id: string; name: string; depth: number }[] = []
  for (const n of tree) {
    if (n.kind !== 'folder') continue
    out.push({ id: n.id, name: n.name, depth })
    out.push(...flatFolders(n.children, depth + 1))
  }
  return out
}

/**
 * Startet das Umbenennen, sobald der Knoten im Baum erscheint
 * (der Baum rendert asynchron – beim ersten Element existiert er anfangs noch gar nicht).
 */
export function editWhenReady(treeRef: React.RefObject<TreeApi<TreeNode> | null>, id: string): void {
  let frames = 0
  const tick = (): void => {
    const api = treeRef.current
    const node = api?.get(id)
    if (api && node) {
      node.openParents()
      api.scrollTo(id)
      void api.edit(id)
      return
    }
    if (++frames < 120) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

function childrenOf(d: TreeNode): readonly TreeNode[] | null {
  return d.kind === 'folder' ? d.children : null
}

function matches(node: NodeApi<TreeNode>, term: string): boolean {
  const q = term.toLowerCase()
  const d = node.data
  if (d.name.toLowerCase().includes(q)) return true
  if (d.kind === 'session') {
    const { host, username, protocol } = d.config
    return userAtHost(username, host, protocol).toLowerCase().includes(q)
  }
  return false
}

/** Bester Verbindungsstatus pro Session (über alle offenen Verbindungen). */
function useSessionStatus(): Map<string, string> {
  const conns = useTabs((s) => s.conns)
  return useMemo(() => {
    const rank: Record<string, number> = { ready: 4, connecting: 3, error: 2, closed: 2, idle: 1 }
    const map = new Map<string, string>()
    for (const c of Object.values(conns)) {
      if (c.kind !== 'ssh') continue
      const prev = map.get(c.sessionId)
      if (!prev || (rank[c.status] ?? 0) > (rank[prev] ?? 0)) map.set(c.sessionId, c.status)
    }
    return map
  }, [conns])
}

/** Top-level folder of a shared file (not renamed, moved or deleted in the tree) */
function isSharedRoot(id: string): boolean {
  return isSharedId(id) && !parseSharedId(id)?.node
}

export function SessionTree({ search, treeRef }: { search: string; treeRef: React.RefObject<TreeApi<TreeNode> | null> }) {
  const tree = useCombinedTree(useSessions((s) => s.tree))
  // Re-render rows when the state of a shared file changes (read-only, offline)
  useShared((s) => s.views)
  const openFolders = useSessions((s) => s.openFolders)
  const containerRef = useRef<HTMLDivElement>(null)
  const { width, height } = useElementSize(containerRef)
  const [menuTarget, setMenuTarget] = useState<string | null>(null)
  const status = useSessionStatus()

  // Anfangszustand der Ordner nur einmal setzen (danach verwaltet der Baum selbst).
  const initialOpenState = useMemo(
    () => Object.fromEntries(openFolders.map((id) => [id, true])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  // Wenn ein Ordner von außen geöffnet werden soll (z. B. neue Session darin) → im Baum öffnen.
  useEffect(() => {
    const api = treeRef.current
    if (!api) return
    for (const id of openFolders) {
      const n = api.get(id)
      if (n && !n.isOpen) n.open()
    }
  }, [openFolders, treeRef])

  const connect = useCallback((id: string) => {
    useTabs.getState().openSession(id)
  }, [])

  const onKeyDownCapture = (e: React.KeyboardEvent): void => {
    const api = treeRef.current
    if (!api || api.isEditing) return
    if ((e.target as HTMLElement).closest('input, textarea')) return
    const focused = api.focusedNode
    if (e.key === 'Enter' && focused) {
      e.preventDefault()
      e.stopPropagation()
      if (focused.data.kind === 'session') {
        const selected = api.selectedNodes.filter((n) => n.data.kind === 'session')
        const targets = selected.length > 1 && focused.isSelected ? selected : [focused]
        for (const n of targets) connect(n.id)
      } else {
        focused.toggle()
      }
    } else if (e.key === 'F2' && focused) {
      e.preventDefault()
      void api.edit(focused)
    } else if (e.key === 'Delete') {
      e.preventDefault()
      const ids = api.selectedIds.size ? [...api.selectedIds] : focused ? [focused.id] : []
      useSessions.getState().remove(ids.filter((id) => !isReadOnlyShared(id)))
    }
  }

  const empty = tree.length === 0

  return (
    <ContextMenu.Root onOpenChange={(open) => !open && setMenuTarget(null)}>
      <ContextMenu.Trigger asChild>
        <div
          ref={containerRef}
          className="min-h-0 flex-1"
          onKeyDownCapture={onKeyDownCapture}
          onContextMenu={(e) => {
            // Rechtsklick ins Leere → Menü für die Wurzel
            if (!(e.target as HTMLElement).closest('[role="treeitem"]')) setMenuTarget(null)
          }}
          data-testid="session-tree"
        >
          {empty ? (
            <EmptyTree />
          ) : (
            width > 0 &&
            height > 0 && (
              <Tree<TreeNode>
                ref={treeRef}
                dndBackend={pointerDnd}
                data={tree}
                idAccessor="id"
                childrenAccessor={childrenOf}
                width={width}
                height={height}
                rowHeight={ROW_HEIGHT}
                indent={14}
                paddingTop={2}
                paddingBottom={8}
                overscanCount={8}
                initialOpenState={initialOpenState}
                openByDefault={false}
                searchTerm={search}
                searchMatch={matches}
                disableDrop={({ parentNode }) => parentNode?.data?.kind === 'session' || isReadOnlyShared(parentNode?.id)}
                disableDrag={(d) => isSharedRoot(d.id)}
                disableEdit={(d) => isSharedRoot(d.id) || isReadOnlyShared(d.id)}
                onMove={({ dragIds, parentId, index }) => useSessions.getState().move(dragIds, parentId, index)}
                onRename={({ id, name }) => useSessions.getState().rename(id, name)}
                onDelete={({ ids }) => useSessions.getState().remove(ids)}
                onToggle={(id) => {
                  const n = treeRef.current?.get(id)
                  if (n) useSessions.getState().setFolderOpen(id, n.isOpen)
                }}
                rowClassName="outline-none"
                className="outline-none"
                aria-label="Sessions"
              >
                {(props) => (
                  <Row {...props} status={status} onConnect={connect} onMenu={setMenuTarget} />
                )}
              </Tree>
            )
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <TreeMenu targetId={menuTarget} treeRef={treeRef} />
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function Row({
  node,
  style,
  dragHandle,
  status,
  onConnect,
  onMenu
}: NodeRendererProps<TreeNode> & {
  status: Map<string, string>
  onConnect: (id: string) => void
  onMenu: (id: string) => void
}) {
  const d = node.data
  const isFolder = d.kind === 'folder'
  const color = d.kind === 'session' ? SESSION_COLOR_HEX[d.config.color] : null
  const sessionStatus = d.kind === 'session' ? status.get(d.id) : undefined

  return (
    <div
      ref={dragHandle}
      style={style}
      data-testid={`tree-item-${d.name}`}
      title={d.kind === 'session' ? `${userAtHost(d.config.username, d.config.host, d.config.protocol)}:${d.config.port}` : undefined}
      className={cn(
        'mx-2 flex h-full items-center gap-1.5 rounded-md pr-2 text-[13px]',
        node.isSelected ? 'bg-selected' : 'hover:bg-hover',
        node.willReceiveDrop && 'bg-accent/15 ring-1 ring-accent ring-inset'
      )}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('input, button')) return
        if (d.kind === 'session') onConnect(d.id)
      }}
      onContextMenu={() => {
        if (!node.isSelected) node.select()
        onMenu(d.id)
      }}
    >
      {isFolder ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={node.isOpen ? 'Zuklappen' : 'Aufklappen'}
          className="-ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-3 hover:text-fg"
          onClick={(e) => {
            e.stopPropagation()
            node.toggle()
          }}
        >
          <ChevronRight size={13} className={cn('transition-transform duration-150', node.isOpen && 'rotate-90')} />
        </button>
      ) : (
        <span className="w-4 shrink-0" />
      )}
      {isFolder && isSharedRoot(d.id) ? (
        <Users size={15} className="shrink-0 text-accent" />
      ) : isFolder ? (
        node.isOpen ? (
          <FolderOpen size={15} className="shrink-0 text-accent" />
        ) : (
          <Folder size={15} className="shrink-0 text-accent" />
        )
      ) : (
        <span className="relative flex h-[15px] w-[15px] shrink-0 items-center justify-center">
          <span
            className="flex h-[15px] w-[15px] items-center justify-center rounded-[4px] text-[8px] font-bold text-white"
            style={{ background: color ?? 'var(--text-3)' }}
            title={d.kind === 'session' && d.config.protocol === 'rdp' ? 'RDP' : 'SSH'}
          >
            {d.kind === 'session' && d.config.protocol === 'rdp' ? <Monitor size={10} strokeWidth={2.5} /> : '›_'}
          </span>
        </span>
      )}
      {node.isEditing ? (
        <RenameInput node={node} />
      ) : (
        <span className="min-w-0 flex-1 truncate">{d.name}</span>
      )}
      {isSharedRoot(d.id) && <SharedBadge id={d.id} />}
      {d.kind === 'folder' && !node.isEditing && (
        <span className="text-[11px] text-fg-3 tabular-nums">{d.children.length || ''}</span>
      )}
      {sessionStatus && <StatusDot status={sessionStatus} />}
    </div>
  )
}

function SharedBadge({ id }: { id: string }) {
  const view = sharedViewFor(id)
  if (!view) return null
  if (view.status !== 'ok') {
    return (
      <span title={view.error} data-testid="shared-offline">
        <CloudOff size={12} className="shrink-0 text-warning" />
      </span>
    )
  }
  if (!view.writable) {
    return (
      <span title={t('Read only')} data-testid="shared-readonly">
        <Lock size={12} className="shrink-0 text-fg-3" />
      </span>
    )
  }
  return null
}

function RenameInput({ node }: { node: NodeApi<TreeNode> }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  return (
    <input
      ref={ref}
      defaultValue={node.data.name}
      spellCheck={false}
      data-testid="rename-input"
      className="h-[22px] min-w-0 flex-1 rounded-[4px] border border-accent bg-input px-1 text-[13px] shadow-[var(--focus-ring)] outline-none"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim()
        if (v && v !== node.data.name) node.submit(v)
        else node.reset()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') node.reset()
        if (e.key === 'Enter') {
          const v = e.currentTarget.value.trim()
          if (v) node.submit(v)
          else node.reset()
        }
      }}
    />
  )
}

function EmptyTree() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 pb-10 text-center">
      <p className="text-[13px] font-medium text-fg-2">{t('No sessions')}</p>
      <p className="text-xs text-fg-3">{t('Create a session to get started. Sessions can be organized in folders.')}</p>
      <button
        type="button"
        className="mt-1 text-xs font-medium text-accent hover:underline"
        onClick={() => useDialogs.getState().openSessionEditor({ mode: 'create', parentId: null })}
      >
        {t('Create first session')}
      </button>
      <button type="button" className="text-xs font-medium text-accent hover:underline" onClick={() => void importSessions(null)} data-testid="import-empty">
        {t('Import sessions …')}
      </button>
    </div>
  )
}

function TreeMenu({ targetId, treeRef }: { targetId: string | null; treeRef: React.RefObject<TreeApi<TreeNode> | null> }) {
  const tree = useCombinedTree(useSessions((s) => s.tree))
  const hasTerms = useTabs((s) => s.layout !== null)
  const node = targetId ? findNode(tree, targetId) : undefined
  const folderId = targetFolderFor(targetId)
  const { openSessionEditor } = useDialogs.getState()
  const sessions = useSessions.getState()
  /** Target is in a shared file that the user may not change */
  const readOnly = isReadOnlyShared(targetId)
  const sharedRoot = !!targetId && isSharedRoot(targetId)

  const newFolder = (): void => {
    editWhenReady(treeRef, sessions.addFolder(folderId))
  }

  const selectedIds = (): string[] => {
    const api = treeRef.current
    if (api && targetId && api.isSelected(targetId) && api.selectedIds.size > 1) return [...api.selectedIds]
    return targetId ? [targetId] : []
  }

  /** SSH-Sessions der Auswahl (Ordner = alle Sessions darin) */
  const selectedSessionIds = (): string[] => {
    const ids = new Set<string>()
    for (const id of selectedIds()) {
      const n = findNode(tree, id)
      const list = !n ? [] : n.kind === 'folder' ? allSessions(n.children) : [n]
      for (const s of list) if (s.config.protocol === 'ssh') ids.add(s.id)
    }
    return [...ids]
  }

  return (
    <ContextMenu.Content className={menuContentClass} data-testid="tree-menu" onCloseAutoFocus={(e) => e.preventDefault()}>
      {node?.kind === 'session' && (
        <>
          <ContextMenu.Item className={menuItemClass} onSelect={() => useTabs.getState().openSession(node.id)}>
            <Play size={14} /> {t('Connect')} <Kbd>↵</Kbd>
          </ContextMenu.Item>
          {hasTerms && (
            <ContextMenu.Item
              className={menuItemClass}
              onSelect={() => useTabs.getState().split('horizontal', { type: 'session', sessionId: node.id })}
              data-testid="open-beside"
            >
              <Columns2 size={14} /> {t('Open on the right')}
            </ContextMenu.Item>
          )}
          {node.config.protocol !== 'rdp' && (
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setConnectAs(node.id)}>
            <UserRoundCog size={14} /> {t('Connect as …')}
          </ContextMenu.Item>
          )}
          {node.config.protocol !== 'rdp' && <ActionSubmenu target={{ kind: 'sessions', sessionIds: selectedSessionIds() }} />}
          {!readOnly && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => openSessionEditor({ mode: 'edit', sessionId: node.id })}>
              <Pencil size={14} /> {t('Edit …')}
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
        </>
      )}
      {node?.kind === 'folder' && (
        <>
          <ContextMenu.Item
            className={menuItemClass}
            disabled={allSessions(node.children).length === 0}
            onSelect={() => {
              const list = allSessions(node.children)
              list.forEach((s, i) => useTabs.getState().openSession(s.id, { background: i < list.length - 1 }))
            }}
          >
            <PlugZap size={14} /> {t('Connect all ({count})', { count: allSessions(node.children).length })}
          </ContextMenu.Item>
          <ActionSubmenu
            target={{ kind: 'sessions', sessionIds: selectedSessionIds() }}
            disabled={selectedSessionIds().length === 0}
          />
          <ContextMenu.Item className={menuItemClass} onSelect={() => void exportSessions(node.id)} data-testid="export-folder">
            <FileOutput size={14} /> {t('Export folder …')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
        </>
      )}
<<<<<<< HEAD
      {!isReadOnlyShared(folderId) && (
=======
      <ContextMenu.Item className={menuItemClass} onSelect={() => openSessionEditor({ mode: 'create', parentId: folderId })}>
        <Plus size={14} /> {t('New session …')}
      </ContextMenu.Item>
      <ContextMenu.Item className={menuItemClass} onSelect={newFolder}>
        <FolderPlus size={14} /> {t('New folder')}
      </ContextMenu.Item>
      <ContextMenu.Item className={menuItemClass} onSelect={() => void importSessions(folderId)} data-testid="import-here">
        <FileInput size={14} /> {t('Import sessions …')}
      </ContextMenu.Item>
      {node && (
>>>>>>> origin/main
        <>
          <ContextMenu.Item className={menuItemClass} onSelect={() => openSessionEditor({ mode: 'create', parentId: folderId })}>
            <Plus size={14} /> {t('New session …')}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={newFolder}>
            <FolderPlus size={14} /> {t('New folder')}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => void importSessions(folderId)} data-testid="import-here">
            <FileInput size={14} /> {t('Import sessions …')}
          </ContextMenu.Item>
        </>
      )}
      {sharedRoot && (
        <>
          <ContextMenu.Item className={menuItemClass} onSelect={() => void api.shared.refresh()} data-testid="shared-refresh">
            <RefreshCw size={14} /> {t('Refresh')}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setSettingsOpen(true, 'general')}>
            <Settings2 size={14} /> {t('Shared session files …')}
          </ContextMenu.Item>
        </>
      )}
      {node && !sharedRoot && (
        <>
          {!readOnly && (
            <>
              <ContextMenu.Separator className={menuSeparatorClass} />
              <ContextMenu.Item className={menuItemClass} onSelect={() => editWhenReady(treeRef, node.id)}>
                <TextCursorInput size={14} /> {t('Rename')} <Kbd>F2</Kbd>
              </ContextMenu.Item>
              <ContextMenu.Item className={menuItemClass} onSelect={() => sessions.duplicate(node.id)}>
                <Copy size={14} /> {t('Duplicate')}
              </ContextMenu.Item>
            </>
          )}
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger className={menuItemClass} data-testid="move-to">
              <FolderInput size={14} /> {readOnly ? t('Copy to') : t('Move to')}
              <ChevronRight size={13} className="ml-auto" />
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent className={cn(menuContentClass, 'max-h-[60vh] overflow-y-auto')} sideOffset={4}>
                {(() => {
                  const ids = selectedIds()
                  const move = (parentId: string | null): void => {
                    const count = parentId ? ((findNode(tree, parentId) as { children: TreeNode[] }).children.length) : tree.length
                    sessions.move(ids, parentId, count)
                  }
                  const targets = flatFolders(tree).filter(
                    (f) => !isReadOnlyShared(f.id) && !ids.some((id) => id === f.id || isDescendant(tree, id, f.id))
                  )
                  return (
                    <>
                      <ContextMenu.Item className={menuItemClass} onSelect={() => move(null)}>
                        {t('Top level')}
                      </ContextMenu.Item>
                      {targets.length > 0 && <ContextMenu.Separator className={menuSeparatorClass} />}
                      {targets.map((f) => (
                        <ContextMenu.Item
                          key={f.id}
                          className={menuItemClass}
                          onSelect={() => move(f.id)}
                          data-testid={`move-to-${f.name}`}
                          style={{ paddingLeft: 8 + f.depth * 14 }}
                        >
                          <Folder size={14} /> {f.name}
                        </ContextMenu.Item>
                      ))}
                    </>
                  )
                })()}
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
          {!readOnly && (
            <>
              <ContextMenu.Separator className={menuSeparatorClass} />
              <ContextMenu.Item className={cn(menuItemClass, menuDangerClass)} onSelect={() => sessions.remove(selectedIds())}>
                <Trash2 size={14} /> {t('Delete')} <Kbd>{t('Del')}</Kbd>
              </ContextMenu.Item>
            </>
          )}
        </>
      )}
    </ContextMenu.Content>
  )
}
