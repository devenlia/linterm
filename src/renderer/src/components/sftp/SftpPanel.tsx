import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  ArrowUp,
  Copy,
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  File,
  FilePen,
  FileSymlink,
  Folder,
  FolderPlus,
  Home,
  Loader2,
  RefreshCw,
  TextCursorInput,
  Trash2,
  Upload,
  X, ShieldAlert } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { RemoteEntry, Result } from '@shared/types'
import { api, cn, formatBytes, formatDate } from '@/lib/util'
import { confirmDialog, textDialog } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { onTransferFinished, useTransfers } from '@/stores/transfers'
import { Button, Checkbox, Field, IconButton, Input, Kbd, menuContentClass, menuDangerClass, menuItemClass, menuSeparatorClass, Modal, Tip } from '../ui'
import { t } from '@shared/i18n'
import { fitToolbar } from '@shared/toolbarFit'
import { stepIndex, typeAheadIndex } from '@shared/fileNav'

const parentOf = (p: string): string => {
  if (p === '/' || !p) return '/'
  const trimmed = p.replace(/\/+$/, '')
  const i = trimmed.lastIndexOf('/')
  return i <= 0 ? '/' : trimmed.slice(0, i)
}
const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

function validName(v: string): string | null {
  if (!v.trim()) return t('Enter a name.')
  if (v.includes('/')) return t('The name must not contain “/”.')
  if (v === '.' || v === '..') return t('Invalid name.')
  return null
}

/** Dateien der Verbindung `connId` (die des aktiven Terminals). */
export function SftpPanel({ connId }: { connId: string }) {
  const status = useTabs((s) => s.conns[connId]?.status)
  const isLocal = useTabs((s) => s.conns[connId]?.kind === 'local')
  const showHidden = useSettings((s) => s.settings.showHiddenFiles)
  const updateSettings = useSettings((s) => s.update)
  const [path, setPath] = useState<string | null>(() => useTabs.getState().conns[connId]?.sftpPath ?? null)
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  // Row the keyboard moves from (the last selected entry; Shift+arrow extends from `anchor` to it)
  const [lead, setLead] = useState<string | null>(null)
  const typeAhead = useRef({ text: '', at: 0 })
  const listRef = useRef<HTMLDivElement>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [editingPath, setEditingPath] = useState(false)
  // The current folder cannot be read without sudo mode (e.g. after sudo mode was ended in it)
  const [denied, setDenied] = useState(false)
  // The ".." entry is highlighted (it is never part of the selection)
  const [parentActive, setParentActive] = useState(false)
  const loadSeq = useRef(0)
  const ready = status === 'ready'

  /* ---------------- sudo ---------------- */
  const [sudoActive, setSudoActive] = useState(false)
  const sudoActiveRef = useRef(false)
  const [sudoAsk, setSudoAsk] = useState<{ resolve: (ok: boolean) => void; canSave: boolean } | null>(null)
  const [sudoWarn, setSudoWarn] = useState<{ resolve: (ok: boolean) => void } | null>(null)
  const setSudo = (active: boolean): void => {
    sudoActiveRef.current = active
    setSudoActive(active)
  }
  useEffect(() => {
    if (ready) void api.sftp.sudoState(connId).then((s) => setSudo(s.active))
  }, [connId, ready])

  /** Nach sudo fragen (gespeichertes Passwort wird zuerst versucht). */
  const askSudo = async (): Promise<boolean> => {
    const state = await api.sftp.sudoState(connId)
    if (state.active) return true
    // Name the risks first (also when a saved password would turn sudo on without asking)
    if (useSettings.getState().settings.sudoWarning) {
      const accepted = await new Promise<boolean>((resolve) => setSudoWarn({ resolve }))
      setSudoWarn(null)
      if (!accepted) return false
    }
    if (state.saved && (await api.sftp.sudoEnable(connId)).ok) {
      setSudo(true)
      return true
    }
    const ok = await new Promise<boolean>((resolve) => setSudoAsk({ resolve, canSave: state.canSave }))
    setSudoAsk(null)
    if (ok) setSudo(true)
    return ok
  }

  /** Aktion ausführen; bei „Keine Berechtigung“ sudo anbieten und wiederholen. */
  const withSudo = async <T,>(op: () => Promise<Result<T>>): Promise<Result<T>> => {
    const r = await op()
    if (r.ok || sudoActiveRef.current || !r.error.includes(t('Permission denied.'))) return r
    return (await askSudo()) ? op() : r
  }
  // Für stabile Callbacks (useCallback) immer die aktuelle Version verwenden
  const withSudoRef = useRef(withSudo)
  withSudoRef.current = withSudo

  /**
   * Lists `target`. With `askSudo: false`, a missing permission does not open the sudo prompt.
   */
  const load = useCallback(
    async (target: string, opts: { keepSelection?: boolean; askSudo?: boolean } = {}) => {
      const seq = ++loadSeq.current
      setLoading(true)
      const list = (): Promise<Result<RemoteEntry[]>> => api.sftp.list(connId, target)
      const r = opts.askSudo === false ? await list() : await withSudoRef.current(list)
      if (seq !== loadSeq.current) return
      setLoading(false)
      // A folder that cannot be read any more (sudo mode ended, prompt cancelled on refresh) is shown
      // as not accessible; failing to open another folder keeps the current one and shows the error.
      const stay = opts.askSudo === false || target === useTabs.getState().conns[connId]?.sftpPath
      if (!r.ok && !(stay && r.error.includes(t('Permission denied.')))) {
        setError(r.error)
        return
      }
      setError(null)
      setDenied(!r.ok)
      setEntries(r.ok ? r.value : [])
      setPath(target)
      setParentActive(false)
      useTabs.getState().setSftpPath(connId, target)
      if (!opts.keepSelection || !r.ok) {
        setSelected(new Set())
        setAnchor(null)
        setLead(null)
      }
    },
    [connId]
  )

  // Beim Verbinden: Startordner (zuletzt besuchter oder Home) laden.
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    void (async () => {
      let start = useTabs.getState().conns[connId]?.sftpPath ?? null
      if (!start) {
        const home = await api.sftp.home(connId)
        if (cancelled) return
        if (!home.ok) {
          setError(home.error)
          return
        }
        start = home.value
      }
      if (!cancelled) await load(start)
    })()
    return () => {
      cancelled = true
    }
  }, [ready, connId, load])

  // Nach abgeschlossenen Uploads neu laden.
  useEffect(
    () =>
      onTransferFinished((e) => {
        if (e.connId === connId && e.direction === 'upload' && path) void load(path, { keepSelection: true })
      }),
    [connId, path, load]
  )

  const visible = useMemo(() => (showHidden ? entries : entries.filter((e) => !e.name.startsWith('.'))), [entries, showHidden])
  const selectedEntries = visible.filter((e) => selected.has(e.path))

  const clickEntry = (e: React.MouseEvent, entry: RemoteEntry): void => {
    setParentActive(false)
    if (e.shiftKey && anchor) {
      const a = visible.findIndex((x) => x.path === anchor)
      const b = visible.findIndex((x) => x.path === entry.path)
      if (a !== -1 && b !== -1) {
        const [from, to] = a < b ? [a, b] : [b, a]
        setSelected(new Set(visible.slice(from, to + 1).map((x) => x.path)))
        setLead(entry.path)
        return
      }
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected)
      if (next.has(entry.path)) next.delete(entry.path)
      else next.add(entry.path)
      setSelected(next)
      setAnchor(entry.path)
      setLead(entry.path)
      return
    }
    setSelected(new Set([entry.path]))
    setAnchor(entry.path)
    setLead(entry.path)
  }

  const open = (entry: RemoteEntry): void => {
    if (entry.isDir) void load(entry.path)
    else if (useSettings.getState().settings.sftpFileAction === 'editor' && !isLocal) openInEditor(entry)
    else void download([entry])
  }

  /** Open the file in the terminal editor: new tab on this connection, as root in sudo mode */
  const openInEditor = (entry: RemoteEntry): string | null => useTabs.getState().openEditor(connId, entry.path, sudoActiveRef.current)
  /** Editor tab opened from the context menu: gets the focus once the menu has closed */
  const editorFromMenu = useRef<string | null>(null)

  const download = async (items: RemoteEntry[]): Promise<void> => {
    if (items.length === 0) return
    const dir = await api.dialog.pickDirectory()
    if (!dir) return
    const r = await withSudo(() => api.sftp.download(connId, items.map((i) => i.path), dir))
    if (!r.ok) toast.error(t('Download failed'), r.error)
  }

  const upload = async (localPaths: string[], targetDir = path): Promise<void> => {
    if (!targetDir || localPaths.length === 0) return
    const r = await withSudo(() => api.sftp.upload(connId, localPaths, targetDir))
    if (!r.ok) toast.error(t('Upload failed'), r.error)
    if (path) void load(path, { keepSelection: true })
  }

  const remove = async (items: RemoteEntry[]): Promise<void> => {
    if (items.length === 0 || !path) return
    const ok = await confirmDialog({
      title: items.length === 1 ? t('Delete “{name}”?', { name: items[0]!.name }) : t('Delete {count} items?', { count: items.length }),
      message: items.some((i) => i.isDir)
        ? t('Folders are deleted with all their contents. This action cannot be undone.')
        : t('This action cannot be undone.'),
      confirmLabel: t('Delete'),
      danger: true
    })
    if (!ok) return
    const r = await withSudo(() => api.sftp.remove(connId, items.map((i) => i.path)))
    if (!r.ok) toast.error(t('Deleting failed'), r.error)
    void load(path)
  }

  const rename = async (entry: RemoteEntry): Promise<void> => {
    if (!path) return
    const name = await textDialog({
      title: t('Rename'),
      label: t('New name'),
      initial: entry.name,
      confirmLabel: t('Rename'),
      validate: validName,
      selectBaseName: !entry.isDir
    })
    if (!name || name === entry.name) return
    const r = await withSudo(() => api.sftp.rename(connId, entry.path, joinPath(path, name)))
    if (!r.ok) toast.error(t('Renaming failed'), r.error)
    void load(path)
  }

  const mkdir = async (): Promise<void> => {
    if (!path) return
    const name = await textDialog({ title: t('New folder'), label: t('Name'), initial: t('New folder'), confirmLabel: t('Create'), validate: validName })
    if (!name) return
    const r = await withSudo(() => api.sftp.mkdir(connId, joinPath(path, name)))
    if (!r.ok) toast.error(t('The folder could not be created'), r.error)
    void load(path)
  }

  const onDrop = (e: React.DragEvent, targetDir?: string): void => {
    e.preventDefault()
    e.stopPropagation()
    setDropTarget(null)
    const files = [...e.dataTransfer.files].map((f) => api.files.pathForFile(f)).filter(Boolean)
    if (files.length) void upload(files, targetDir ?? path)
  }

  const isFileDrag = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files')

  /* ---------------- keyboard navigation ---------------- */
  // Rows as the keyboard sees them: the ".." entry (outside the root folder), then the entries
  const hasParentRow = !!path && path !== '/'
  const rowOffset = hasParentRow ? 1 : 0
  const rowCount = visible.length + rowOffset
  const currentRow = (): number => {
    if (parentActive) return 0
    const key = lead ?? anchor
    const i = key ? visible.findIndex((x) => x.path === key) : -1
    return i === -1 ? -1 : i + rowOffset
  }

  /** Moves the keyboard to `row`; with `extend`, the selection grows from the anchor to it. */
  const moveTo = (row: number, extend: boolean): void => {
    if (row < 0) return
    if (row < rowOffset) {
      // The ".." entry is highlighted, never selected
      setSelected(new Set())
      setAnchor(null)
      setLead(null)
      setParentActive(true)
      scrollToRow('sftp-parent-entry')
      return
    }
    const entry = visible[row - rowOffset]!
    setParentActive(false)
    const a = extend && anchor ? visible.findIndex((x) => x.path === anchor) : -1
    if (a !== -1) {
      const b = row - rowOffset
      const [from, to] = a < b ? [a, b] : [b, a]
      setSelected(new Set(visible.slice(from, to + 1).map((x) => x.path)))
    } else {
      setSelected(new Set([entry.path]))
      setAnchor(entry.path)
    }
    setLead(entry.path)
    scrollToRow(`sftp-entry-${entry.name}`)
  }

  const scrollToRow = (testId: string): void => {
    requestAnimationFrame(() => {
      const list = listRef.current
      const row = list && [...list.querySelectorAll<HTMLElement>('[data-testid]')].find((el) => el.dataset.testid === testId)
      row?.scrollIntoView({ block: 'nearest' })
    })
  }

  /** Arrow keys, Home/End and type-ahead. Returns whether the key was handled. */
  const navigateByKey = (e: React.KeyboardEvent): boolean => {
    const page = Math.max(1, Math.floor((listRef.current?.clientHeight ?? 260) / 26) - 1)
    const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }
    if (e.key in steps && !e.ctrlKey && !e.metaKey && !e.altKey) {
      moveTo(stepIndex(currentRow(), steps[e.key]!, rowCount), e.shiftKey)
      return true
    }
    // Type-ahead: letters jump to the first entry whose name starts with them
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ta = typeAhead.current
      const now = Date.now()
      if (now - ta.at > 800) ta.text = ''
      if (e.key === ' ' && !ta.text) return false
      ta.text += e.key
      ta.at = now
      const cur = currentRow() - rowOffset
      const i = typeAheadIndex(
        visible.map((x) => x.name),
        ta.text,
        cur < 0 ? -1 : cur
      )
      if (i !== -1) moveTo(i + rowOffset, false)
      return true
    }
    return false
  }

  // After going up, the folder we came from is selected, as in common file managers
  const cameFrom = useRef<string | null>(null)
  const goParent = (): void => {
    if (!path || path === '/') return
    cameFrom.current = path
    void load(parentOf(path))
  }
  useEffect(() => {
    const from = cameFrom.current
    if (!from || path !== parentOf(from)) return
    cameFrom.current = null
    const entry = visible.find((x) => x.path === from)
    if (!entry) return
    setSelected(new Set([entry.path]))
    setAnchor(entry.path)
    setLead(entry.path)
    scrollToRow(`sftp-entry-${entry.name}`)
  }, [path, visible])
  const goHome = async (): Promise<void> => {
    const r = await api.sftp.home(connId)
    if (r.ok) void load(r.value)
    else toast.error(t('The home directory could not be opened'), r.error)
  }

  const tools: ToolAction[] = [
    { id: 'parent', label: t('Parent folder'), icon: <ArrowUp size={15} />, disabled: !path || path === '/', onSelect: goParent },
    { id: 'home', label: t('Home directory'), icon: <Home size={15} />, onSelect: () => void goHome() },
    {
      id: 'refresh',
      label: t('Refresh'),
      icon: <RefreshCw size={14} className={cn(loading && 'animate-spin')} />,
      onSelect: () => path && void load(path, { keepSelection: true })
    },
    {
      id: 'hidden',
      label: showHidden ? t('Hide hidden files') : t('Show hidden files'),
      icon: showHidden ? <Eye size={15} /> : <EyeOff size={15} />,
      active: showHidden,
      onSelect: () => updateSettings({ showHiddenFiles: !showHidden })
    },
    { id: 'mkdir', label: t('New folder'), icon: <FolderPlus size={15} />, onSelect: () => void mkdir() },
    {
      id: 'upload',
      label: t('Upload files'),
      icon: <Upload size={15} />,
      onSelect: async () => {
        const files = await api.dialog.pickFiles()
        if (files) void upload(files)
      }
    }
  ]

  if (isLocal) {
    return (
      <div className="flex w-full flex-col bg-sidebar">
        <PanelHeader title={t('Files')} onClose={() => useTabs.getState().toggleSftp(false)} />
        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-fg-3">
          {t('The active terminal is local. Select an SSH terminal to browse its files.')}
        </div>
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="flex w-full flex-col bg-sidebar">
        <PanelHeader title={t('Files')} onClose={() => useTabs.getState().toggleSftp(false)} />
        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-fg-3">
          {status === 'connecting' ? t('Connecting …') : t('Not connected. Files are shown once the connection is established.')}
        </div>
      </div>
    )
  }

  return (
    <div className="flex w-full min-w-0 flex-col bg-sidebar" data-testid="sftp-panel">
      <PanelHeader
        title={t('Files')}
        onClose={() => useTabs.getState().toggleSftp(false)}
        actions={tools}
        badge={
          sudoActive && (
            <button
              type="button"
              title={t('End sudo mode')}
              data-testid="sudo-badge"
              onClick={async () => {
                await api.sftp.sudoDisable(connId)
                setSudo(false)
                // Do not ask for sudo again right away: show that the folder is not accessible instead
                if (path) void load(path, { keepSelection: true, askSudo: false })
              }}
              className="mr-1 inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-warning px-2 text-[10px] font-bold tracking-wide text-black/80 uppercase hover:brightness-110"
            >
              sudo <X size={10} />
            </button>
          )
        }
      />

      {/* Pfadleiste */}
      <div className="border-b border-line px-2 pb-2">
        {editingPath ? (
          <input
            autoFocus
            defaultValue={path ?? ''}
            spellCheck={false}
            className="h-6 w-full rounded-md border border-accent bg-input px-2 font-mono text-xs shadow-[var(--focus-ring)]"
            onBlur={() => setEditingPath(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditingPath(false)
              if (e.key === 'Enter') {
                const v = e.currentTarget.value.trim()
                setEditingPath(false)
                if (!v) return
                if (v === '~' || v.startsWith('~/')) {
                  void api.sftp.home(connId).then((h) => {
                    if (h.ok) void load(v === '~' ? h.value : joinPath(h.value, v.slice(2)))
                  })
                } else {
                  void load(v.startsWith('/') ? v : joinPath(path ?? '/', v))
                }
              }
            }}
          />
        ) : (
          <Breadcrumbs path={path ?? ''} onNavigate={(p) => void load(p)} onEdit={() => setEditingPath(true)} />
        )}
      </div>

      {/* Liste */}
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          <div
            ref={listRef}
            data-testid="sftp-list"
            role="listbox"
            aria-multiselectable
            aria-label={t('Files')}
            className={cn('relative min-h-0 flex-1 overflow-y-auto py-1 outline-none', dropTarget === '.' && 'bg-accent/10 ring-2 ring-accent ring-inset')}
            tabIndex={0}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSelected(new Set())
            }}
            onDragOver={(e) => {
              if (!isFileDrag(e)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              if (dropTarget === null) setDropTarget('.')
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null)
            }}
            onDrop={(e) => onDrop(e)}
            onKeyDown={(e) => {
              if (navigateByKey(e)) {
                e.preventDefault()
                return
              }
              if (e.key === 'Delete') void remove(selectedEntries)
              if (e.key === 'F2' && selectedEntries.length === 1) void rename(selectedEntries[0]!)
              if (e.key === 'Enter' && selectedEntries.length === 1) open(selectedEntries[0]!)
              if (e.key === 'Enter' && parentActive && selectedEntries.length === 0) goParent()
              if (e.key === 'Backspace') goParent()
              if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
                e.preventDefault()
                setSelected(new Set(visible.map((x) => x.path)))
              }
            }}
          >
            {error && (
              <div className="m-2 rounded-md bg-danger/10 p-2 text-xs text-danger">
                {error}
                <button type="button" className="ml-2 underline" onClick={() => path && void load(path)}>
                  {t('Try again')}
                </button>
              </div>
            )}
            {path && path !== '/' && (
              <div
                data-testid="sftp-parent-entry"
                role="option"
                aria-selected={parentActive}
                className={cn('mx-1 flex h-[26px] items-center gap-2 rounded-md px-2 text-[13px]', parentActive ? 'bg-selected' : 'hover:bg-hover')}
                title={t('Parent folder')}
                onMouseDown={(e) => {
                  if (e.button !== 0 && e.button !== 2) return
                  setSelected(new Set())
                  setAnchor(null)
                  setParentActive(true)
                }}
                onDoubleClick={goParent}
                // Not a drop target: dropping here must not upload into the current folder by accident
                onDragOver={(e) => {
                  if (!isFileDrag(e)) return
                  e.preventDefault()
                  e.stopPropagation()
                  e.dataTransfer.dropEffect = 'none'
                  setDropTarget(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setDropTarget(null)
                }}
              >
                <Folder size={15} className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate">..</span>
              </div>
            )}
            {denied && !error && (
              <div className="m-2 flex flex-col gap-2 rounded-md bg-danger/10 p-3 text-xs" data-testid="sftp-denied">
                <div className="font-semibold text-danger">{t('Permission denied.')}</div>
                <div className="text-fg-2">{t('This folder can only be opened in sudo mode.')}</div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" disabled={!path || path === '/'} onClick={goParent}>
                    {t('Parent folder')}
                  </Button>
                  <Button size="sm" onClick={() => void goHome()}>
                    {t('Home directory')}
                  </Button>
                  <Button size="sm" data-testid="sftp-denied-sudo" onClick={() => path && void load(path)}>
                    {t('Enable sudo mode …')}
                  </Button>
                </div>
              </div>
            )}
            {!error && !denied && visible.length === 0 && !loading && (
              <div className="p-6 text-center text-xs text-fg-3">{t('Folder is empty. Drag files here to upload them.')}</div>
            )}
            {visible.map((entry) => (
              <div
                key={entry.path}
                data-testid={`sftp-entry-${entry.name}`}
                role="option"
                aria-selected={selected.has(entry.path)}
                className={cn(
                  'mx-1 flex h-[26px] items-center gap-2 rounded-md px-2 text-[13px]',
                  selected.has(entry.path) ? 'bg-selected' : 'hover:bg-hover',
                  dropTarget === entry.path && 'bg-accent/15 ring-1 ring-accent ring-inset'
                )}
                title={`${entry.name}\n${entry.isDir ? t('Folder') : formatBytes(entry.size)} · ${formatDate(entry.mtime)}`}
                onMouseDown={(e) => {
                  if (e.button === 0) clickEntry(e, entry)
                  if (e.button === 2 && !selected.has(entry.path)) {
                    setSelected(new Set([entry.path]))
                    setAnchor(entry.path)
                  }
                }}
                onDoubleClick={() => open(entry)}
                onDragOver={(e) => {
                  if (!entry.isDir || !isFileDrag(e)) return
                  e.preventDefault()
                  e.stopPropagation()
                  e.dataTransfer.dropEffect = 'copy'
                  setDropTarget(entry.path)
                }}
                onDrop={(e) => entry.isDir && onDrop(e, entry.path)}
              >
                {entry.isDir ? (
                  <Folder size={15} className="shrink-0 text-accent" />
                ) : entry.isLink ? (
                  <FileSymlink size={15} className="shrink-0 text-fg-3" />
                ) : (
                  <File size={15} className="shrink-0 text-fg-3" />
                )}
                <span className={cn('min-w-0 flex-1 truncate', entry.name.startsWith('.') && 'opacity-60')}>{entry.name}</span>
                <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{entry.isDir ? '' : formatBytes(entry.size)}</span>
              </div>
            ))}
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            className={menuContentClass}
            onCloseAutoFocus={(e) => {
              const termId = editorFromMenu.current
              editorFromMenu.current = null
              if (!termId) return
              // Keyboard input belongs to the editor, not to the file list
              e.preventDefault()
              useTabs.getState().activate(termId)
            }}
          >
            {selectedEntries.length > 0 && (
              <>
                {!isLocal && (
                  <ContextMenu.Item
                    className={menuItemClass}
                    disabled={selectedEntries.length !== 1 || selectedEntries[0]!.isDir}
                    onSelect={() => (editorFromMenu.current = openInEditor(selectedEntries[0]!))}
                    data-testid="sftp-open-editor"
                  >
                    <FilePen size={14} /> {t('Open in terminal editor')}
                  </ContextMenu.Item>
                )}
                <ContextMenu.Item className={menuItemClass} onSelect={() => void download(selectedEntries)}>
                  <Download size={14} /> {t('Download …')}
                </ContextMenu.Item>
                <ContextMenu.Item className={menuItemClass} disabled={selectedEntries.length !== 1} onSelect={() => void rename(selectedEntries[0]!)}>
                  <TextCursorInput size={14} /> {t('Rename')} <Kbd>F2</Kbd>
                </ContextMenu.Item>
                <ContextMenu.Item className={menuItemClass} onSelect={() => void api.clipboard.writeText(selectedEntries.map((e) => e.path).join('\n'))}>
                  <Copy size={14} /> {t('Copy path')}
                </ContextMenu.Item>
                <ContextMenu.Separator className={menuSeparatorClass} />
              </>
            )}
            <ContextMenu.Item className={menuItemClass} onSelect={() => void mkdir()}>
              <FolderPlus size={14} /> {t('New folder …')}
            </ContextMenu.Item>
            <ContextMenu.Item
              className={menuItemClass}
              onSelect={async () => {
                const files = await api.dialog.pickFiles()
                if (files) void upload(files)
              }}
            >
              <Upload size={14} /> {t('Upload …')}
            </ContextMenu.Item>
            <ContextMenu.Item className={menuItemClass} onSelect={() => path && void load(path, { keepSelection: true })}>
              <RefreshCw size={14} /> {t('Refresh')}
            </ContextMenu.Item>
            {selectedEntries.length > 0 && (
              <>
                <ContextMenu.Separator className={menuSeparatorClass} />
                <ContextMenu.Item className={cn(menuItemClass, menuDangerClass)} onSelect={() => void remove(selectedEntries)}>
                  <Trash2 size={14} /> {t('Delete')} <Kbd>{t('Del')}</Kbd>
                </ContextMenu.Item>
              </>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>

      <TransferList connId={connId} />
      {sudoWarn && <SudoWarningDialog onDone={sudoWarn.resolve} />}
      {sudoAsk && <SudoDialog connId={connId} canSave={sudoAsk.canSave} onDone={sudoAsk.resolve} />}
    </div>
  )
}

type ToolAction = { id: string; label: string; icon: ReactNode; onSelect: () => void; disabled?: boolean; active?: boolean }

/** Width of one toolbar button (28 px) plus the gap between buttons. */
const TOOL_SLOT = 30

/**
 * Header with title and toolbar. Buttons that do not fit into the width of the panel
 * move into a "More actions" menu, so that every action stays reachable.
 */
function PanelHeader({ title, onClose, badge, actions = [] }: { title: string; onClose: () => void; badge?: ReactNode; actions?: ToolAction[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLSpanElement>(null)
  const badgeRef = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState(actions.length)
  const hasBadge = !!badge

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const style = getComputedStyle(el)
      const inner = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const used = (titleRef.current?.offsetWidth ?? 0) + (badgeRef.current?.offsetWidth ?? 0) + TOOL_SLOT
      setFit(fitToolbar(inner - used, actions.length, TOOL_SLOT))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [actions.length, hasBadge])

  const shown = actions.slice(0, fit)
  const more = actions.slice(fit)

  return (
    <div ref={ref} className="flex h-10 shrink-0 items-center gap-0.5 overflow-hidden px-2" data-testid="sftp-toolbar">
      <span ref={titleRef} className="mr-auto shrink-0 pr-1 pl-1 text-xs font-semibold tracking-wide text-fg-2 uppercase">
        {title}
      </span>
      {hasBadge && (
        <span ref={badgeRef} className="inline-flex shrink-0">
          {badge}
        </span>
      )}
      {shown.map((a) => (
        <IconButton key={a.id} label={a.label} active={a.active} disabled={a.disabled} onClick={a.onSelect} data-testid={`sftp-tool-${a.id}`}>
          {a.icon}
        </IconButton>
      ))}
      {more.length > 0 && (
        <DropdownMenu.Root>
          <Tip label={t('More actions')}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label={t('More actions')}
                data-testid="sftp-tool-more"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-active"
              >
                <Ellipsis size={15} />
              </button>
            </DropdownMenu.Trigger>
          </Tip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass} onCloseAutoFocus={(e) => e.preventDefault()}>
              {more.map((a) => (
                <DropdownMenu.Item key={a.id} className={menuItemClass} disabled={a.disabled} onSelect={a.onSelect} data-testid={`sftp-menu-${a.id}`}>
                  {a.icon} {a.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      <IconButton label={t('Close')} onClick={onClose}>
        <X size={15} />
      </IconButton>
    </div>
  )
}

function Breadcrumbs({ path, onNavigate, onEdit }: { path: string; onNavigate: (p: string) => void; onEdit: () => void }) {
  const parts = path.split('/').filter(Boolean)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth
  }, [path])
  return (
    <div
      ref={ref}
      className="flex h-6 items-center overflow-x-auto rounded-md bg-active px-1.5 font-mono text-xs whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onDoubleClick={onEdit}
      title={t('Double-click to edit')}
    >
      <button type="button" className="rounded px-0.5 text-fg-2 hover:text-fg" onClick={() => onNavigate('/')}>
        /
      </button>
      {parts.map((part, i) => (
        <span key={i} className="flex items-center">
          <button
            type="button"
            className={cn('rounded px-0.5 hover:text-fg', i === parts.length - 1 ? 'text-fg' : 'text-fg-2')}
            onClick={() => onNavigate('/' + parts.slice(0, i + 1).join('/'))}
          >
            {part}
          </button>
          {i < parts.length - 1 && <span className="text-fg-3">/</span>}
        </span>
      ))}
      <span className="min-w-4 flex-1 self-stretch" onClick={onEdit} />
    </div>
  )
}

function TransferList({ connId }: { connId: string }) {
  const byId = useTransfers((s) => s.byId)
  const order = useTransfers((s) => s.order)
  const items = order.map((id) => byId[id]!).filter((tr) => tr && tr.connId === connId)
  if (items.length === 0) return null
  const hasFinished = items.some((tr) => tr.status !== 'running')

  return (
    <div className="max-h-[40%] shrink-0 overflow-y-auto border-tr border-line" data-testid="transfer-list">
      <div className="flex h-8 items-center px-3">
        <span className="text-xs font-semibold tracking-wide text-fg-2 uppercase">{t('Transfers')}</span>
        {hasFinished && (
          <button type="button" className="ml-auto text-xs text-accent hover:underline" onClick={() => useTransfers.getState().clearFinished(connId)}>
            {t('Clear completed')}
          </button>
        )}
      </div>
      {items
        .slice()
        .reverse()
        .map((tr) => {
          const pct = tr.total > 0 ? Math.min(100, Math.round((tr.bytes / tr.total) * 100)) : tr.status === 'done' ? 100 : 0
          return (
            <div key={tr.id} className="flex items-center gap-2 px-3 py-1.5">
              {tr.status === 'running' ? (
                <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
              ) : tr.direction === 'upload' ? (
                <Upload size={13} className="shrink-0 text-fg-3" />
              ) : (
                <Download size={13} className="shrink-0 text-fg-3" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 truncate text-xs">{tr.name}</span>
                  <span
                    className={cn(
                      'shrink-0 text-[11px] tabular-nums',
                      tr.status === 'error' ? 'text-danger' : tr.status === 'done' ? 'text-success' : 'text-fg-3'
                    )}
                  >
                    {tr.status === 'running'
                      ? `${pct} %`
                      : tr.status === 'done'
                        ? t('Done')
                        : tr.status === 'cancelled'
                          ? t('Cancelled')
                          : t('Error')}
                  </span>
                </div>
                {tr.status === 'running' ? (
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-active">
                    <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${pct}%` }} />
                  </div>
                ) : (
                  <div className="truncate text-[11px] text-fg-3" title={tr.message}>
                    {tr.message ?? formatBytes(tr.total)}
                  </div>
                )}
              </div>
              {tr.status === 'running' && (
                <button
                  type="button"
                  aria-label={t('Cancel')}
                  onClick={() => api.sftp.cancelTransfer(tr.id)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )
        })}
    </div>
  )
}

/** Names the risks of sudo mode before it is turned on; can be switched off for good. */
function SudoWarningDialog({ onDone }: { onDone: (ok: boolean) => void }) {
  const [hide, setHide] = useState(false)
  const accept = (): void => {
    if (hide) useSettings.getState().update({ sudoWarning: false })
    onDone(true)
  }

  return (
    <Modal
      open
      onClose={() => onDone(false)}
      width={480}
      icon={<ShieldAlert size={26} className="text-warning" />}
      title={t('Enable sudo mode?')}
      description={t('In sudo mode, the file browser works with administrator rights (root) on this server.')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={accept} data-testid="sudo-warning-accept">
            {t('I understand, continue')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="sudo-warning">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px]">
          <li>{t('All files on the server, including system files, can be read, modified and deleted. There are no safeguards against unintended changes.')}</li>
          <li>{t('Deleting or overwriting critical files (for example in /etc or /boot) can render the server inoperable or prevent further access. These changes cannot be undone.')}</li>
          <li>{t('Uploaded files and new folders are owned by root. Other users and services may not be able to access them until the owner is changed.')}</li>
          <li>{t('LinTerm keeps the sudo password in memory until sudo mode is ended or the connection is closed. It is only stored permanently if you choose to save it, encrypted with the master password.')}</li>
        </ul>
        <Checkbox checked={hide} onChange={setHide} label={t('Do not show this warning again')} />
        <div className="text-xs text-fg-3">{t('The warning can be re-enabled in the settings.')}</div>
      </div>
    </Modal>
  )
}

/** Rückfrage bei „Keine Berechtigung“: mit sudo erneut versuchen. */
function SudoDialog({ connId, canSave, onDone }: { connId: string; canSave: boolean; onDone: (ok: boolean) => void }) {
  const [password, setPassword] = useState('')
  const [save, setSave] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const r = await api.sftp.sudoEnable(connId, password, save)
    setBusy(false)
    if (r.ok) onDone(true)
    else {
      setError(r.error)
      setPassword('')
    }
  }

  return (
    <Modal
      open
      onClose={() => onDone(false)}
      width={420}
      icon={<ShieldAlert size={26} className="text-warning" />}
      title={t('Permission denied')}
      description={t('Try again with sudo? File operations on this connection will then run with administrator rights until sudo mode is ended or the connection is closed.')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="sudo-form" disabled={busy} data-testid="sudo-submit">
            {t('Continue with sudo')}
          </Button>
        </>
      }
    >
      <form
        id="sudo-form"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label={t('sudo password')} error={error}>
          <Input type="password" autoFocus value={password} invalid={!!error} onChange={(e) => setPassword(e.target.value)} data-testid="sudo-password" />
        </Field>
        {canSave && <Checkbox checked={save} onChange={setSave} label={t('Save for this session')} />}
      </form>
    </Modal>
  )
}
