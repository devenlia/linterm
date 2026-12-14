import * as ContextMenu from '@radix-ui/react-context-menu'
import { Tree, type NodeApi, type NodeRendererProps, type TreeApi } from 'react-arborist'
import { ChevronRight, Columns2, Monitor, Folder, FolderInput, FolderOpen, FolderPlus, Pencil, Play, Plus, Copy, Trash2, TextCursorInput, PlugZap, UserRoundCog, FileInput, FileOutput, Users, Lock, CloudOff, RefreshCw, Settings2, Network } from 'lucide-react'
import { TouchBackend } from 'react-dnd-touch-backend'
import type { BackendFactory } from 'dnd-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { allSessions, findNode, isDescendant, sortTree } from '@shared/tree'
import { sessionStatuses } from '@shared/connStatus'
import type { TreeNode } from '@shared/types'
import { useElementSize } from '@/lib/hooks'
import { cn, SESSION_COLOR_HEX } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { targetFolderFor, useSessions } from '@/stores/sessions'
import { useLocale, userAtHost, useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { Kbd, menuContentClass, menuDangerClass, menuItemClass, menuSeparatorClass, StatusDot } from '../ui'
import { ActionSubmenu } from '../ActionSubmenu'
import { exportSessions, importSessions } from '../dialogs/SessionImportDialog'
import { isReadOnlyShared, sharedRoots, sharedViewFor, useShared } from '@/stores/shared'
import { isSharedId, parseSharedId } from '@shared/sharedSessions'
import { isSectionId, SECTION_PRIVATE, SECTION_SHARED, sectionCollapsedKey, storedParentId, withoutSections, withSections } from '@shared/treeSections'
import { api } from '@/lib/util'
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
  // Section headers are shown for their matching contents only
  if (isSectionId(d.id)) return false
  if (d.name.toLowerCase().includes(q)) return true
  if (d.kind === 'session') {
    const { host, username, protocol, credential } = d.config
    return userAtHost(username, host, protocol, credential).toLowerCase().includes(q)
  }
  return false
}

/** Best connection status per session (over all open SSH and RDP connections) */
function useSessionStatus(): Map<string, string> {
  const conns = useTabs((s) => s.conns)
  return useMemo(() => sessionStatuses(Object.values(conns)), [conns])
}

/**
 * Tree as shown: personal sessions followed by the shared files, each sorted as set in the settings.
 * With shared files, both are put into the sections "Private" and "Shared" (see shared/treeSections.ts).
 * Only the display is sorted; the saved order stays as it is.
 */
function useDisplayTree(): TreeNode[] {
  const personal = useSessions((s) => s.tree)
  const views = useShared((s) => s.views)
  const mode = useSettings((s) => s.settings.sessionTreeSort)
  const locale = useLocale()
  return useMemo(
    () =>
      withSections(
        sortTree(personal, mode, locale),
        sharedRoots(views).map((root) => (root.kind === 'folder' ? { ...root, children: sortTree(root.children, mode, locale) } : root)),
        { private: t('Private'), shared: t('Shared') }
      ),
    [personal, views, mode, locale]
  )
}

/** Top-level folder of a shared file (not renamed, moved or deleted in the tree) */
function isSharedRoot(id: string): boolean {
  return isSharedId(id) && !parseSharedId(id)?.node
}

export function SessionTree({ search, treeRef }: { search: string; treeRef: React.RefObject<TreeApi<TreeNode> | null> }) {
  const tree = useDisplayTree()
  const sorted = useSettings((s) => s.settings.sessionTreeSort !== 'manual')
  // Re-render rows when the state of a shared file changes (read-only, offline)
  useShared((s) => s.views)
  const openFolders = useSessions((s) => s.openFolders)
  const containerRef = useRef<HTMLDivElement>(null)
  const { width, height } = useElementSize(containerRef)
  const [menuTarget, setMenuTarget] = useState<string | null>(null)
  const status = useSessionStatus()

  // Anfangszustand der Ordner nur einmal setzen (danach verwaltet der Baum selbst).
  const initialOpenState = useMemo(
    () => ({
      ...Object.fromEntries(openFolders.map((id) => [id, true])),
      // Sections are open unless the user collapsed them
      [SECTION_PRIVATE]: !openFolders.includes(sectionCollapsedKey(SECTION_PRIVATE)),
      [SECTION_SHARED]: !openFolders.includes(sectionCollapsedKey(SECTION_SHARED))
    }),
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
      useSessions.getState().remove(ids.filter((id) => !isReadOnlyShared(id) && !isSectionId(id)))
    }
  }

  const empty = tree.length === 0
  const sectioned = tree.some((n) => isSectionId(n.id))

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
                disableDrop={({ parentNode, dragNodes }) =>
                  parentNode?.data?.kind === 'session' ||
                  // With sections, the top level holds only the sections, and "Shared" only the shared files
                  (sectioned && (parentNode?.isRoot || parentNode?.id === SECTION_SHARED)) ||
                  isReadOnlyShared(parentNode?.id) ||
                  // Sorted list: moving within the same folder would not change what is shown
                  (sorted && dragNodes.every((n) => n.parent?.id === parentNode?.id))
                }
                disableDrag={(d) => isSharedRoot(d.id) || isSectionId(d.id)}
                disableEdit={(d) => isSharedRoot(d.id) || isSectionId(d.id) || isReadOnlyShared(d.id)}
                onMove={({ dragIds, parentId, index }) =>
                  useSessions.getState().move(dragIds.filter((id) => !isSectionId(id)), storedParentId(parentId), index)
                }
                onRename={({ id, name }) => useSessions.getState().rename(id, name)}
                onDelete={({ ids }) => useSessions.getState().remove(ids.filter((id) => !isSectionId(id)))}
                onToggle={(id) => {
                  const n = treeRef.current?.get(id)
                  if (!n) return
                  if (isSectionId(id)) useSessions.getState().setFolderOpen(sectionCollapsedKey(id), !n.isOpen)
                  else useSessions.getState().setFolderOpen(id, n.isOpen)
                }}
                rowClassName="outline-none"
                className="outline-none"
                aria-label="Sessions"
              >
                {(props) => (
                  <Row {...props} sectioned={sectioned} status={status} onConnect={connect} onMenu={setMenuTarget} />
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

/** Header of the "Private" or "Shared" section: folds the section, with a button for its main command */
function SectionHeader({
  node,
  style,
  onMenu
}: {
  node: NodeApi<TreeNode>
  style: React.CSSProperties
  onMenu: (id: string | null) => void
}) {
  const d = node.data
  const shared = d.id === SECTION_SHARED
  const children = d.kind === 'folder' ? d.children : []
  // Private: number of sessions; Shared: number of shared files
  const count = shared ? children.length : allSessions(children).length
  return (
    <div
      style={style}
      data-testid={shared ? 'section-shared' : 'section-private'}
      aria-label={d.name}
      className={cn(
        'mx-2 flex h-full items-center gap-1.5 rounded-md pr-1 pl-0.5 text-[11px] font-semibold tracking-wide text-fg-3 uppercase select-none',
        node.isFocused ? 'bg-hover' : 'hover:bg-hover',
        node.willReceiveDrop && 'bg-accent/15 ring-1 ring-accent ring-inset'
      )}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        node.toggle()
      }}
      onContextMenu={() => onMenu(shared ? SECTION_SHARED : null)}
    >
      <ChevronRight size={13} className={cn('shrink-0 transition-transform duration-150', node.isOpen && 'rotate-90')} />
      {shared ? <Users size={13} className="shrink-0" /> : <Lock size={13} className="shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{d.name}</span>
      <span className="font-normal tracking-normal tabular-nums">{count || ''}</span>
      <button
        type="button"
        tabIndex={-1}
        aria-label={shared ? t('Refresh') : t('New session …')}
        title={shared ? t('Refresh') : t('New session …')}
        data-testid={shared ? 'section-shared-refresh' : 'section-private-new'}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-active hover:text-fg"
        onClick={(e) => {
          e.stopPropagation()
          if (shared) void api.shared.refresh()
          else useDialogs.getState().openSessionEditor({ mode: 'create', parentId: null })
        }}
      >
        {shared ? <RefreshCw size={12} /> : <Plus size={13} />}
      </button>
    </div>
  )
}

function Row({
  node,
  style: arboristStyle,
  dragHandle,
  sectioned,
  status,
  onConnect,
  onMenu
}: NodeRendererProps<TreeNode> & {
  sectioned: boolean
  status: Map<string, string>
  onConnect: (id: string) => void
  onMenu: (id: string | null) => void
}) {
  const d = node.data
  if (isSectionId(d.id)) return <SectionHeader node={node} style={arboristStyle} onMenu={onMenu} />
  // The contents of a section start at the left edge, as without sections
  const style = sectioned ? { ...arboristStyle, paddingLeft: Math.max(0, node.level - 1) * node.tree.indent } : arboristStyle
  const isFolder = d.kind === 'folder'
  const color = d.kind === 'session' ? SESSION_COLOR_HEX[d.config.color] : null
  const sessionStatus = d.kind === 'session' ? status.get(d.id) : undefined

  return (
    <div
      ref={dragHandle}
      style={style}
      data-testid={`tree-item-${d.name}`}
      title={d.kind === 'session' ? `${userAtHost(d.config.username, d.config.host, d.config.protocol, d.config.credential)}:${d.config.port}` : undefined}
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
        <Network size={15} className="shrink-0 text-accent" />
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
      {sessionStatus && (
        <span className="flex" data-testid="tree-status" data-status={sessionStatus}>
          <StatusDot status={sessionStatus} />
        </span>
      )}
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
  const tree = withoutSections(useDisplayTree())
  if (targetId === SECTION_SHARED) {
    return (
      <ContextMenu.Content className={menuContentClass} data-testid="tree-menu" onCloseAutoFocus={(e) => e.preventDefault()}>
        <ContextMenu.Item className={menuItemClass} onSelect={() => void api.shared.refresh()} data-testid="shared-refresh-all">
          <RefreshCw size={14} /> {t('Refresh')}
        </ContextMenu.Item>
        <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setSettingsOpen(true, 'sharing')}>
          <Settings2 size={14} /> {t('Shared session files …')}
        </ContextMenu.Item>
      </ContextMenu.Content>
    )
  }
  return <ItemMenu tree={tree} targetId={targetId} treeRef={treeRef} />
}

function ItemMenu({
  tree,
  targetId,
  treeRef
}: {
  tree: TreeNode[]
  targetId: string | null
  treeRef: React.RefObject<TreeApi<TreeNode> | null>
}) {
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
      // SSH and RDP sessions: the actions menu offers what runs on them (shell scripts or Windows actions)
      for (const s of list) ids.add(s.id)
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
          <ActionSubmenu target={{ kind: 'sessions', sessionIds: selectedSessionIds() }} />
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
      {!isReadOnlyShared(folderId) && (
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
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setSettingsOpen(true, 'sharing')}>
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
