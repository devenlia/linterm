import * as ContextMenu from '@radix-ui/react-context-menu'
import { Tree, type CursorProps, type NodeApi, type NodeRendererProps, type TreeApi } from 'react-arborist'
import { ChevronRight, Columns2, Files, Folder, FolderInput, FolderOpen, FolderPlus, Pencil, Play, Plus, Copy, Trash2, TextCursorInput, PlugZap, UserRoundCog, FileInput, FileOutput, Users, Lock, CloudOff, RefreshCw, Settings2 } from 'lucide-react'
import { TouchBackend } from 'react-dnd-touch-backend'
import type { BackendFactory } from 'dnd-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { allSessions, findNode, isDescendant, sortTree } from '@shared/tree'
import { sessionStatuses } from '@shared/connStatus'
import { hasHost, loginProtocol, type TreeNode } from '@shared/types'
import { useElementSize } from '@/lib/hooks'
import { provides } from '@/lib/provides'
import { animateFolder } from '@/lib/motion'
import { cn } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { targetFolderFor, useSessions } from '@/stores/sessions'
import { useLocale, sessionTarget, useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { Kbd, menuContentClass, menuDangerClass, menuItemClass, menuSeparatorClass, StatusDot } from '../ui'
import { SessionIcon } from '../ui/SessionIcon'
import { ActionSubmenu } from '../ActionSubmenu'
import { isBlocked } from '@/stores/policy'
import { exportSessions, importSessions } from '../dialogs/SessionImportDialog'
import { isReadOnlyShared, sharedRoots, sharedViewFor, useShared } from '@/stores/shared'
import { sharedRootId } from '@shared/sharedSessions'
import { isSectionHeaderId, isSectionId, isSharedRootId, SECTION_PRIVATE, sectionCollapsedKey, storedParentId, withoutSections, withSections } from '@shared/treeSections'
import { api } from '@/lib/util'
import { t } from '@shared/i18n'

const ROW_HEIGHT = 28
/** Height of a section header; all but the first have a line and some space above */
const SECTION_HEIGHT = 32
const SECTION_GAP = 16
const INDENT = 16
/** Space left of the arrows at the top level */
const ROW_PADDING = 4
/** Column of the folder arrows; empty for sessions, so all symbols and names line up */
const ARROW_WIDTH = 18
const ARROW_SIZE = 12

function rowHeight(node: NodeApi<TreeNode>): number {
  if (!isSectionHeaderId(node.data.id)) return ROW_HEIGHT
  return node.rowIndex ? SECTION_HEIGHT + SECTION_GAP : SECTION_HEIGHT
}

/** Line that shows where dragged entries are dropped */
function DropCursor({ top, left }: CursorProps) {
  return <div className="pointer-events-none absolute right-2 z-10 h-0.5 rounded-full bg-accent" style={{ top: top - 1, left: left + ROW_PADDING + ARROW_WIDTH }} />
}

/** The contents of a section start at the left edge like the header, so sections do not add a level */
function SectionDropCursor(props: CursorProps) {
  return <DropCursor {...props} left={Math.max(0, props.left - INDENT)} />
}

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
  if (isSectionHeaderId(d.id)) return false
  if (d.name.toLowerCase().includes(q)) return true
  if (d.kind === 'session') {
    return sessionTarget(d.config).toLowerCase().includes(q)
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
 * With shared files, the list has the section "Private" and one section per shared file (see shared/treeSections.ts).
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
        { private: t('Private') }
      ).filter((n) => provides('personalSessions') || !isSectionId(n.id)),
    [personal, views, mode, locale]
  )
}

/** Top-level folder of a shared file (not renamed, moved or deleted in the tree) */
const isSharedRoot = isSharedRootId

export function SessionTree({ search, treeRef }: { search: string; treeRef: React.RefObject<TreeApi<TreeNode> | null> }) {
  const tree = useDisplayTree()
  const sorted = useSettings((s) => s.settings.sessionTreeSort !== 'manual')
  // Re-render rows when the state of a shared file changes (read-only, offline)
  useShared((s) => s.views)
  const openFolders = useSessions((s) => s.openFolders)
  const sharedSourceIds = useShared((s) => s.views.map((v) => v.id).join('\n'))
  const containerRef = useRef<HTMLDivElement>(null)
  const { width, height } = useElementSize(containerRef)
  const [menuTarget, setMenuTarget] = useState<string | null>(null)
  const status = useSessionStatus()

  // Set the initial state of the folders only once (afterwards the tree manages it)
  const initialOpenState = useMemo(
    () => ({
      ...Object.fromEntries(openFolders.filter((id) => !isSectionHeaderId(id)).map((id) => [id, true])),
      // Sections are open unless the user collapsed them
      [SECTION_PRIVATE]: !openFolders.includes(sectionCollapsedKey(SECTION_PRIVATE))
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  // Sections of shared files are open unless the user collapsed them, also for files added later
  useEffect(() => {
    const api = treeRef.current
    if (!api) return
    for (const id of sharedSourceIds ? sharedSourceIds.split('\n') : []) {
      const n = api.get(sharedRootId(id))
      if (n && !n.isOpen && !useSessions.getState().openFolders.includes(sectionCollapsedKey(n.id))) n.open()
    }
  }, [sharedSourceIds, treeRef, width, height])

  // Open a folder in the tree when it is opened from elsewhere (e.g. a new session in it)
  useEffect(() => {
    const api = treeRef.current
    if (!api) return
    for (const id of openFolders) {
      // Sections use their own key; IDs of shared files from older versions are ignored
      if (isSectionHeaderId(id)) continue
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
  const sectioned = tree.some((n) => isSectionHeaderId(n.id))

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
                rowHeight={rowHeight}
                indent={INDENT}
                renderCursor={sectioned ? SectionDropCursor : DropCursor}
                paddingTop={2}
                paddingBottom={8}
                overscanCount={8}
                initialOpenState={initialOpenState}
                openByDefault={false}
                searchTerm={search}
                searchMatch={matches}
                disableDrop={({ parentNode, dragNodes }) =>
                  parentNode?.data?.kind === 'session' ||
                  // With sections, the top level holds only the sections
                  (sectioned && parentNode?.isRoot) ||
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
                  if (containerRef.current && !search) animateFolder(containerRef.current, n.isOpen)
                  if (isSectionHeaderId(id)) useSessions.getState().setFolderOpen(sectionCollapsedKey(id), !n.isOpen)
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

/**
 * Header of a section: "Private" or a shared file. Folds the section and offers the main command:
 * a new session for "Private", refreshing for a shared file. The arrow and the command appear under
 * the pointer or with the keyboard focus; the number of sessions is shown while the section is collapsed.
 */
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
  const shared = isSharedRoot(d.id)
  const view = shared ? sharedViewFor(d.id) : undefined
  const count = d.kind === 'folder' ? allSessions(d.children).length : 0
  const onHover = node.isFocused ? '' : 'reveal group-hover:opacity-100'
  return (
    <div style={{ ...style, paddingLeft: 0 }} className="flex h-full flex-col justify-end">
      {!!node.rowIndex && <div className="mx-4 mb-auto h-px translate-y-2 bg-line" />}
      <div
        data-node-id={d.id}
        data-testid={shared ? `section-shared-${d.name}` : 'section-private'}
        aria-label={d.name}
        title={view?.path}
        className={cn(
          'group mx-2 mb-0.5 flex h-7 shrink-0 items-center gap-[7px] rounded-md pr-1 pl-2 text-xs font-semibold text-fg-2 select-none',
          node.isFocused ? 'bg-hover' : 'hover:bg-hover',
          node.willReceiveDrop && 'bg-accent/15 ring-1 ring-accent ring-inset'
        )}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) return
          node.toggle()
        }}
        onContextMenu={() => onMenu(shared ? d.id : null)}
      >
        {shared ? <Users size={13} className="shrink-0" /> : <Lock size={13} className="shrink-0" />}
        <span className="min-w-0 truncate">{d.name}</span>
        <ChevronRight
          size={13}
          className={cn('shrink-0 text-fg-3 transition-transform duration-150', node.isOpen && 'rotate-90', node.isOpen && onHover)}
        />
        <span className="flex-1" />
        {shared && <SharedBadge id={d.id} />}
        {!node.isOpen && <span className="text-[11px] font-normal text-fg-3 tabular-nums">{count || ''}</span>}
        <button
          type="button"
          tabIndex={-1}
          aria-label={shared ? t('Refresh') : t('New session …')}
          title={shared ? t('Refresh') : t('New session …')}
          data-testid={shared ? `section-shared-${d.name}-refresh` : 'section-private-new'}
          className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-active hover:text-fg', onHover)}
          onClick={(e) => {
            e.stopPropagation()
            if (shared) void api.shared.refresh()
            else useDialogs.getState().openSessionEditor({ mode: 'create', parentId: null })
          }}
        >
          {shared ? <RefreshCw size={12} /> : <Plus size={13} />}
        </button>
      </div>
    </div>
  )
}

/** Arrow and folder symbol in front of the name of a folder; a click on either folds the folder */
function FolderToggle({ node }: { node: NodeApi<TreeNode> }) {
  const Icon = node.isOpen ? FolderOpen : Folder
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={node.isOpen ? t('Collapse') : t('Expand')}
      data-testid="folder-toggle"
      className="flex h-5 shrink-0 items-center text-fg-2 hover:text-fg"
      onClick={(e) => {
        e.stopPropagation()
        node.toggle()
      }}
    >
      <span className="flex shrink-0 text-fg-3" style={{ width: ARROW_WIDTH }}>
        <ChevronRight size={ARROW_SIZE} className={cn('shrink-0 transition-transform duration-150', node.isOpen && 'rotate-90')} />
      </span>
      <span className="flex w-4 shrink-0 justify-center">
        <Icon size={15} />
      </span>
    </button>
  )
}

function Row({
  node,
  style,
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
  if (sectioned && isSectionHeaderId(d.id)) return <SectionHeader node={node} style={style} onMenu={onMenu} />
  const depth = Math.max(0, node.level - (sectioned ? 1 : 0))
  const sessionStatus = d.kind === 'session' ? status.get(d.id) : undefined
  const count = d.kind === 'folder' && !node.isOpen ? allSessions(d.children).length : 0

  return (
    <div
      ref={dragHandle}
      style={{ ...style, paddingLeft: ROW_PADDING + depth * INDENT }}
      data-node-id={d.id}
      data-testid={`tree-item-${d.name}`}
      title={d.kind === 'session' ? sessionTarget(d.config) + (hasHost(d.config.protocol) ? `:${d.config.port}` : '') : undefined}
      className={cn(
        'relative mx-2 flex h-full items-center gap-1.5 rounded-md pr-2 text-[13px]',
        node.isSelected ? 'bg-selected' : 'hover:bg-hover',
        node.willReceiveDrop && 'bg-accent/15 ring-1 ring-accent ring-inset'
      )}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('input, button')) return
        if (d.kind === 'session') onConnect(d.id)
        else node.toggle()
      }}
      onContextMenu={() => {
        if (!node.isSelected) node.select()
        onMenu(d.id)
      }}
    >
      {/* Lines that connect the contents of the open folders above */}
      {Array.from({ length: depth }, (_, i) => (
        <span key={i} className="absolute inset-y-0 w-px bg-line-strong" style={{ left: ROW_PADDING + ARROW_SIZE / 2 + i * INDENT }} />
      ))}
      {d.kind === 'folder' ? <FolderToggle node={node} /> : <span style={{ marginLeft: ARROW_WIDTH }}><SessionIcon config={d.config} /></span>}
      {node.isEditing ? (
        <RenameInput node={node} />
      ) : (
        <span className={cn('min-w-0 flex-1 truncate', d.kind === 'folder' && 'font-semibold')}>{d.name}</span>
      )}
      {count > 0 && !node.isEditing && <span className="text-[11px] text-fg-3 tabular-nums">{count}</span>}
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
      {provides('personalSessions') ? <CreateFirst /> : <p className="text-xs text-fg-3">{t('No sessions have been shared with you.')}</p>}
    </div>
  )
}

function CreateFirst() {
  return (
    <>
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
    </>
  )
}

function TreeMenu({ targetId, treeRef }: { targetId: string | null; treeRef: React.RefObject<TreeApi<TreeNode> | null> }) {
  const tree = withoutSections(useDisplayTree())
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

  // Nothing to offer in a list that contains only shared sessions of others
  if (!node && !provides('personalSessions')) return null
  /** Something follows after the first part of the menu */
  const more = sharedRoot || !readOnly || provides('personalSessions')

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
          {node.config.protocol === 'ssh' && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => useTabs.getState().openFiles(node.id)} data-testid="open-files">
              <Files size={14} /> {t('Open files')}
            </ContextMenu.Item>
          )}
          {loginProtocol(node.config.protocol) === 'ssh' && (
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setConnectAs(node.id)}>
            <UserRoundCog size={14} /> {t('Connect as …')}
          </ContextMenu.Item>
          )}
          {(node.config.protocol === 'ssh' || node.config.protocol === 'rdp') && <ActionSubmenu target={{ kind: 'sessions', sessionIds: selectedSessionIds() }} />}
          {!readOnly && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => openSessionEditor({ mode: 'edit', sessionId: node.id })}>
              <Pencil size={14} /> {t('Edit …')}
            </ContextMenu.Item>
          )}
          {more && <ContextMenu.Separator className={menuSeparatorClass} />}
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
          {provides('personalSessions') && (
            <ContextMenu.Item className={menuItemClass} disabled={isBlocked('sessionExport')} onSelect={() => void exportSessions(node.id)} data-testid="export-folder">
              <FileOutput size={14} /> {t('Export folder …')}
            </ContextMenu.Item>
          )}
          {more && <ContextMenu.Separator className={menuSeparatorClass} />}
        </>
      )}
      {!isReadOnlyShared(folderId) && (folderId !== null || provides('personalSessions')) && (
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
          {provides('sharedFiles') && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setSettingsOpen(true, 'sharing')}>
              <Settings2 size={14} /> {t('Shared session files …')}
            </ContextMenu.Item>
          )}
        </>
      )}
      {node && !sharedRoot && (!readOnly || provides('personalSessions')) && (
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
