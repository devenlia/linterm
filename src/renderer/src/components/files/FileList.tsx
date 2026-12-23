import * as ContextMenu from '@radix-ui/react-context-menu'
import { ArrowDown, ArrowUp, File, FileSymlink, Folder, Home, RefreshCw } from 'lucide-react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react'
import { modeString, sortFiles, type FileSort, type FileSortKey, type LocalListing } from '@shared/files'
import { t } from '@shared/i18n'
import type { RemoteEntry, Result } from '@shared/types'
import { api, cn, formatBytes, formatDate } from '@/lib/util'
import { useSettings } from '@/stores/settings'
import { Breadcrumbs, PanelHeader, PathInput, type ToolAction } from '../sftp/PanelHeader'
import { DeniedNotice, isDenied } from '../sftp/sudo'
import { useFileSelection } from '../sftp/useFileSelection'
import { menuContentClass } from '../ui'
import { startFileDrag, useFileDrag, type DropTarget, type Side } from './drag'

export interface FileListHandle {
  path: () => string | null
  open: (path: string, opts?: { askSudo?: boolean }) => Promise<void>
  /** Reads the folder again and keeps the selection */
  refresh: () => void
  focus: () => void
}

/** Where the files of a pane come from */
export interface FileSource {
  list: (path: string, askSudo: boolean) => Promise<Result<LocalListing>>
  /** Folder shown first */
  start: () => Promise<Result<string>>
  home: () => Promise<Result<string>>
  /** Path typed by the user */
  resolve: (dir: string, input: string) => Promise<string | null>
}

export interface PaneActions {
  open: (entry: RemoteEntry) => void
  copy: (items: RemoteEntry[]) => void
  rename: (entry: RemoteEntry) => void
  remove: (items: RemoteEntry[]) => void
}

interface Props {
  termId: string
  side: Side
  title: string
  icon: ReactNode
  source: FileSource
  actions: PaneActions
  tools: ToolAction[]
  /** Shown before the buttons: sudo mode, bookmarks */
  badge: (path: string | null, open: (path: string) => void) => ReactNode
  menu: (selected: RemoteEntry[]) => ReactNode
  onMenuClosed?: (e: Event) => void
  /** This pane has the keyboard focus or had it last */
  current: boolean
  onFocus: () => void
  onSwitch: () => void
  onPath?: (path: string) => void
  onDrop: (items: RemoteEntry[], target: DropTarget) => void
  /** Files dropped from other programs; without it they are not accepted */
  onDropFiles?: (paths: string[], dir: string) => void
  /** Without permission to read a folder: sudo can be offered */
  canSudo: boolean
}

const COLUMNS: Record<Side, string> = {
  local: 'grid-cols-[16px_minmax(0,1fr)_64px_136px]',
  remote: 'grid-cols-[16px_minmax(0,1fr)_64px_136px] @md:grid-cols-[16px_minmax(0,1fr)_64px_136px_84px]'
}

/** One side of a file tab: the files of this computer or of the server */
export const FileList = forwardRef<FileListHandle, Props>(function FileList(props, ref) {
  const { termId, side, source, actions, current, onFocus, onSwitch, onPath } = props
  const showHidden = useSettings((s) => s.settings.showHiddenFiles)
  const [listing, setListing] = useState<LocalListing | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [denied, setDenied] = useState(false)
  const [editingPath, setEditingPath] = useState(false)
  const [sort, setSort] = useState<FileSort>({ key: 'name', desc: false })
  const [fileDrop, setFileDrop] = useState<string | null>(null)
  const drop = useFileDrag((s) => (s.target?.termId === termId && s.target.side === side ? s.target : null))
  const selection = useFileSelection(side)
  const { selected, parentActive, listRef, clear } = selection
  const seq = useRef(0)
  const pathRef = useRef<string | null>(null)
  /** Another folder is being opened */
  const navigating = useRef(false)
  /** Folder to select after going up, as in common file managers */
  const cameFrom = useRef<string | null>(null)

  const load = useCallback(
    async (path: string, opts: { keepSelection?: boolean; askSudo?: boolean } = {}) => {
      const own = ++seq.current
      navigating.current = path !== pathRef.current
      setLoading(true)
      const r = await source.list(path, opts.askSudo !== false)
      if (own !== seq.current) return
      navigating.current = false
      setLoading(false)
      if (!r.ok) {
        // The current folder cannot be read any more: show that instead of old contents. Another folder is not opened.
        if (isDenied(r.error) && (pathRef.current === path || pathRef.current === null)) {
          setDenied(true)
          setError(null)
          setListing((l) => l && { ...l, entries: [] })
        } else setError(r.error)
        return
      }
      pathRef.current = r.value.path
      setListing(r.value)
      setError(null)
      setDenied(false)
      if (!opts.keepSelection) clear()
      onPath?.(r.value.path)
    },
    [source, clear, onPath]
  )

  useEffect(() => {
    let stale = false
    void source.start().then((r) => {
      if (stale) return
      if (r.ok) void load(r.value)
      else {
        setLoading(false)
        setError(r.error)
      }
    })
    return () => {
      stale = true
    }
  }, [source, load])

  const entries = useMemo(() => {
    const all = listing?.entries ?? []
    return sortFiles(showHidden ? all : all.filter((e) => !e.name.startsWith('.')), sort)
  }, [listing, showHidden, sort])
  const parent = listing?.parent ?? null
  selection.setRows(entries, parent !== null)
  const chosen = useMemo(() => entries.filter((e) => selected.has(e.path)), [entries, selected])

  const refresh = useCallback(() => {
    // Reading the old folder again would cancel opening the new one
    if (pathRef.current !== null && !navigating.current) void load(pathRef.current, { keepSelection: true })
  }, [load])
  const goParent = (): void => {
    if (!listing || parent === null) return
    cameFrom.current = listing.path
    void load(parent)
  }
  const goHome = async (): Promise<void> => {
    const r = await source.home()
    if (r.ok) void load(r.value)
    else setError(r.error)
  }
  const { select } = selection
  useEffect(() => {
    const entry = cameFrom.current !== null && entries.find((e) => e.path === cameFrom.current)
    if (!entry) return
    cameFrom.current = null
    select(entry)
  }, [entries, select])

  useImperativeHandle(ref, () => ({ path: () => pathRef.current, open: load, refresh, focus: () => listRef.current?.focus() }), [load, refresh, listRef])

  const open = (entry: RemoteEntry): void => {
    if (entry.isDir) void load(entry.path)
    else actions.open(entry)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (selection.navigateByKey(e)) return e.preventDefault()
    const one = chosen.length === 1 ? chosen[0]! : null
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey) onSwitch()
    else if (e.key === 'F5') actions.copy(chosen)
    else if (e.key === 'Delete' && chosen.length > 0) actions.remove(chosen)
    else if (e.key === 'F2' && one) actions.rename(one)
    else if (e.key === 'Enter' && one) open(one)
    else if ((e.key === 'Enter' && parentActive) || e.key === 'Backspace') goParent()
    else if ((e.ctrlKey || e.metaKey) && e.key === 'a') selection.selectAll()
    else if ((e.ctrlKey || e.metaKey) && e.key === 'r') refresh()
    else return
    e.preventDefault()
  }

  const pressRow = (e: React.MouseEvent, entry: RemoteEntry): void => {
    if (e.button === 2) {
      if (!selected.has(entry.path)) selection.select(entry)
      return
    }
    if (e.button !== 0) return
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey
    // Pressing one of several selected rows may start dragging all of them: select only this one after a click
    const keep = plain && selected.has(entry.path)
    if (!keep) selection.click(e, entry)
    if (!plain) return
    startFileDrag(e, { termId, side }, () => (keep ? chosen : [entry]), props.onDrop, () => keep && selection.click({ shiftKey: false, ctrlKey: false, metaKey: false }, entry))
  }

  /* Files from other programs */
  const accepts = (e: React.DragEvent): boolean => !!props.onDropFiles && e.dataTransfer.types.includes('Files')
  const dragOver = (e: React.DragEvent, target: string): void => {
    if (!accepts(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    setFileDrop(target)
  }
  const dropFiles = (e: React.DragEvent, dir: string | null): void => {
    e.preventDefault()
    e.stopPropagation()
    setFileDrop(null)
    const files = [...e.dataTransfer.files].map((f) => api.files.pathForFile(f)).filter(Boolean)
    if (dir !== null && files.length > 0) props.onDropFiles?.(files, dir)
  }

  const tools: ToolAction[] = [
    { id: 'parent', label: t('Parent folder'), icon: <ArrowUp size={15} />, disabled: parent === null, onSelect: goParent },
    { id: 'home', label: t('Home directory'), icon: <Home size={15} />, onSelect: () => void goHome() },
    { id: 'refresh', label: t('Refresh'), icon: <RefreshCw size={14} className={cn(loading && 'animate-spin')} />, onSelect: refresh },
    ...props.tools
  ]
  const columns = COLUMNS[side]
  const paneDrop = fileDrop === '.' || (drop && !drop.folder)
  const size = chosen.reduce((n, e) => n + (e.isDir ? 0 : e.size), 0)

  return (
    <section
      className="@container flex h-full min-w-0 flex-col"
      aria-label={props.title}
      data-file-pane={side}
      data-file-pane-term={termId}
      data-pane-current={current}
      data-testid={`${side}-pane`}
      onMouseDown={onFocus}
      onFocusCapture={onFocus}
    >
      <PanelHeader title={props.title} icon={props.icon} actions={tools} testId={side} badge={props.badge(listing?.path ?? null, (p) => void load(p))} />
      <div className="flex shrink-0 items-center gap-1.5 px-2 pb-2">
        {listing && listing.drives.length > 1 && (
          <select
            aria-label={t('Drive')}
            className="h-6 shrink-0 rounded-md bg-active px-1 font-mono text-xs"
            value={listing.crumbs[0]?.path}
            onChange={(e) => void load(e.target.value)}
            data-testid="local-drive"
          >
            {listing.drives.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        )}
        <div className="min-w-0 flex-1">
          {editingPath ? (
            <PathInput
              path={listing?.path ?? ''}
              onDone={(input) => {
                setEditingPath(false)
                if (input) void source.resolve(listing?.path ?? '/', input).then((p) => {
                    if (p !== null) void load(p)
                  })
                listRef.current?.focus()
              }}
            />
          ) : (
            <Breadcrumbs crumbs={listing?.crumbs ?? []} onNavigate={(p) => void load(p)} onEdit={() => setEditingPath(true)} />
          )}
        </div>
      </div>

      <div className={cn('grid h-7 shrink-0 items-center gap-2 border-y border-line px-3 text-xs text-fg-3', columns)}>
        <SortHeader className="col-span-2" id="name" label={t('Name')} sort={sort} onSort={setSort} />
        <SortHeader className="justify-end" id="size" label={t('Size')} sort={sort} onSort={setSort} />
        <SortHeader id="mtime" label={t('Modified')} sort={sort} onSort={setSort} />
        {side === 'remote' && <SortHeader className="hidden @md:flex" id="mode" label={t('Permissions')} sort={sort} onSort={setSort} />}
      </div>

      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <div
            ref={listRef}
            role="listbox"
            tabIndex={0}
            aria-multiselectable
            aria-label={props.title}
            data-testid={`${side}-list`}
            className={cn('min-h-0 flex-1 overflow-y-auto py-1 outline-none', paneDrop && 'bg-accent/10 ring-2 ring-accent ring-inset')}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) clear()
            }}
            onDragOver={(e) => dragOver(e, '.')}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileDrop(null)
            }}
            onDrop={(e) => dropFiles(e, listing?.path ?? null)}
            onKeyDown={onKeyDown}
          >
            {error && (
              <div className="m-2 rounded-md bg-danger/10 p-2 text-xs break-words text-danger" data-testid={`${side}-error`}>
                {error}
                <button type="button" className="ml-2 underline" onClick={() => (pathRef.current === null ? void goHome() : refresh())}>
                  {t('Try again')}
                </button>
              </div>
            )}
            {parent !== null && (
              <div
                role="option"
                aria-selected={parentActive}
                data-testid={`${side}-parent-entry`}
                title={t('Parent folder')}
                className={cn('mx-1 grid h-[26px] items-center gap-2 rounded-md px-2 text-[13px]', columns, parentActive ? 'bg-selected' : 'hover:bg-hover')}
                onMouseDown={(e) => e.button === 0 && selection.selectParent()}
                onDoubleClick={goParent}
                // Not a drop target: dropping here must not copy into the current folder by accident
                onDragOver={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  e.dataTransfer.dropEffect = 'none'
                  setFileDrop(null)
                }}
                onDrop={(e) => dropFiles(e, null)}
              >
                <Folder size={15} className="text-accent" />
                <span>..</span>
              </div>
            )}
            {denied && !error && (
              <DeniedNotice
                atRoot={parent === null}
                onParent={goParent}
                onHome={() => void goHome()}
                onSudo={props.canSudo ? () => pathRef.current !== null && void load(pathRef.current) : undefined}
              />
            )}
            {!error && !denied && !loading && listing && entries.length === 0 && <div className="p-6 text-center text-xs text-fg-3">{t('Folder is empty.')}</div>}
            {entries.map((entry) => (
              <div
                key={entry.path}
                role="option"
                aria-selected={selected.has(entry.path)}
                data-testid={`${side}-entry-${entry.name}`}
                {...(entry.isDir ? { 'data-folder-path': entry.path, 'data-folder-name': entry.name } : {})}
                className={cn(
                  'mx-1 grid h-[26px] items-center gap-2 rounded-md px-2 text-[13px]',
                  columns,
                  selected.has(entry.path) ? (current ? 'bg-selected' : 'bg-active') : 'hover:bg-hover',
                  (fileDrop === entry.path || drop?.folder?.path === entry.path) && 'bg-accent/15 ring-1 ring-accent ring-inset'
                )}
                title={entry.name}
                onMouseDown={(e) => pressRow(e, entry)}
                onDoubleClick={() => open(entry)}
                onDragOver={(e) => entry.isDir && dragOver(e, entry.path)}
                onDrop={(e) => entry.isDir && dropFiles(e, entry.path)}
              >
                {entry.isDir ? (
                  <Folder size={15} className="text-accent" />
                ) : entry.isLink ? (
                  <FileSymlink size={15} className="text-fg-3" />
                ) : (
                  <File size={15} className="text-fg-3" />
                )}
                <span className={cn('truncate', entry.name.startsWith('.') && 'opacity-60')}>{entry.name}</span>
                <span className="text-right text-xs text-fg-3 tabular-nums">{entry.isDir ? '' : formatBytes(entry.size)}</span>
                <span className="truncate text-xs text-fg-3 tabular-nums">{formatDate(entry.mtime)}</span>
                {side === 'remote' && <span className="hidden font-mono text-[11px] text-fg-3 @md:block">{modeString(entry.mode)}</span>}
              </div>
            ))}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content className={menuContentClass} data-testid={`${side}-menu`} onCloseAutoFocus={props.onMenuClosed}>
            {props.menu(chosen)}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>

      <div className="flex h-[26px] shrink-0 items-center border-t border-line px-3.5 text-xs text-fg-3 tabular-nums" data-testid={`${side}-summary`}>
        <span className="truncate">
          {chosen.length > 0
            ? t('{selected} of {count} selected, {size}', { selected: chosen.length, count: entries.length, size: formatBytes(size) })
            : t('Items: {count}', { count: entries.length })}
        </span>
      </div>
    </section>
  )
})

function SortHeader({ id, label, sort, onSort, className }: { id: FileSortKey; label: string; sort: FileSort; onSort: (s: FileSort) => void; className?: string }) {
  const active = sort.key === id
  // Sizes and times are usually looked up from the largest or newest one
  const desc = active ? !sort.desc : id === 'size' || id === 'mtime'
  const Arrow = sort.desc ? ArrowDown : ArrowUp
  return (
    <button type="button" className={cn('flex min-w-0 items-center gap-1 hover:text-fg', active && 'text-fg-2', className)} onClick={() => onSort({ key: id, desc })}>
      <span className="truncate">{label}</span>
      {active && <Arrow size={11} className="shrink-0" />}
    </button>
  )
}
