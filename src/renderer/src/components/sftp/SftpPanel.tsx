import * as ContextMenu from '@radix-ui/react-context-menu'
import {
  ArrowUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  File,
  FilePen,
  FileSymlink,
  Folder,
  FolderPlus,
  Home,
  LockKeyhole,
  PenLine,
  RefreshCw,
  TextCursorInput,
  Trash2,
  Upload
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RemoteEntry, Result } from '@shared/types'
import { changePermissions, copyFiles, deleteQuestion, editLocally, joinPath, parentOf, remoteCrumbs, resolveRemotePath, validName } from '@/lib/files'
import { api, cn, formatBytes, formatDate } from '@/lib/util'
import { confirmDialog, textDialog } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { onTransferFinished } from '@/stores/transfers'
import { Kbd, menuContentClass, menuDangerClass, menuItemClass, menuSeparatorClass } from '../ui'
import { Breadcrumbs, PanelHeader, PathInput, type ToolAction } from './PanelHeader'
import { DeniedNotice, isDenied, isSudoActive, SudoBadge, useSudo } from './sudo'
import { TransferList } from './Transfers'
import { useFileSelection } from './useFileSelection'
import { t } from '@shared/i18n'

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
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [editingPath, setEditingPath] = useState(false)
  // The current folder cannot be read without sudo mode (e.g. after sudo mode was ended in it)
  const [denied, setDenied] = useState(false)
  const loadSeq = useRef(0)
  const ready = status === 'ready'

  const sudo = useSudo(connId)
  const { withSudo } = sudo
  const selection = useFileSelection('sftp')
  const { clear, selected, parentActive } = selection

  /**
   * Lists `target`. With `askSudo: false`, a missing permission does not open the sudo prompt.
   */
  const load = useCallback(
    async (target: string, opts: { keepSelection?: boolean; askSudo?: boolean } = {}) => {
      const seq = ++loadSeq.current
      setLoading(true)
      const list = (): Promise<Result<RemoteEntry[]>> => api.sftp.list(connId, target)
      const r = opts.askSudo === false ? await list() : await withSudo(list)
      if (seq !== loadSeq.current) return
      setLoading(false)
      // A folder that cannot be read any more (sudo mode ended, prompt cancelled on refresh) is shown
      // as not accessible; failing to open another folder keeps the current one and shows the error.
      const stay = opts.askSudo === false || target === useTabs.getState().conns[connId]?.sftpPath
      if (!r.ok && !(stay && isDenied(r.error))) {
        setError(r.error)
        return
      }
      setError(null)
      setDenied(!r.ok)
      setEntries(r.ok ? r.value : [])
      setPath(target)
      useTabs.getState().setSftpPath(connId, target)
      if (!opts.keepSelection || !r.ok) clear()
    },
    [connId, withSudo, clear]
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

  const open = (entry: RemoteEntry): void => {
    if (entry.isDir) void load(entry.path)
    else {
      const action = useSettings.getState().settings.sftpFileAction
      if (action === 'local') void editLocally(connId, entry.path, withSudo)
      else if (action === 'editor') openInEditor(entry)
      else void download([entry])
    }
  }

  /** Open the file in the terminal editor: new tab on this connection, as root in sudo mode */
  const openInEditor = (entry: RemoteEntry): string | null => useTabs.getState().openEditor(connId, entry.path, isSudoActive(connId))
  /** Editor tab opened from the context menu: gets the focus once the menu has closed */
  const editorFromMenu = useRef<string | null>(null)

  const download = async (items: RemoteEntry[]): Promise<void> => {
    if (items.length === 0) return
    const dir = await api.dialog.pickDirectory()
    if (!dir) return
    await copyFiles({ connId, direction: 'download', sources: items.map((i) => i.path), targetDir: dir, sudo })
  }

  const upload = async (localPaths: string[], targetDir = path): Promise<void> => {
    if (!targetDir || localPaths.length === 0) return
    await copyFiles({ connId, direction: 'upload', sources: localPaths, targetDir, sudo })
    if (path) void load(path, { keepSelection: true })
  }

  const remove = async (items: RemoteEntry[]): Promise<void> => {
    if (items.length === 0 || !path) return
    const ok = await confirmDialog(deleteQuestion(items))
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
  const { listRef, navigateByKey } = selection
  selection.setRows(visible, !!path && path !== '/')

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
    selection.select(entry)
  }, [path, visible, selection])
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

  const crumbs = useMemo(() => remoteCrumbs(path ?? '/'), [path])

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
          // Do not ask for sudo again right away: show that the folder is not accessible instead
          sudo.active && <SudoBadge sudo={sudo} onEnded={() => path && void load(path, { keepSelection: true, askSudo: false })} />
        }
      />

      {/* Pfadleiste */}
      <div className="border-b border-line px-2 pb-2">
        {editingPath ? (
          <PathInput
            path={path ?? ''}
            onDone={(v) => {
              setEditingPath(false)
              if (v) void resolveRemotePath(connId, path ?? '/', v).then((p) => {
                if (p) void load(p)
              })
            }}
          />
        ) : (
          <Breadcrumbs crumbs={crumbs} onNavigate={(p) => void load(p)} onEdit={() => setEditingPath(true)} />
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
              if (e.target === e.currentTarget) clear()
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
                selection.selectAll()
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
                  selection.selectParent()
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
              <DeniedNotice atRoot={!path || path === '/'} onParent={goParent} onHome={() => void goHome()} onSudo={() => path && void load(path)} />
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
                  if (e.button === 0) selection.click(e, entry)
                  if (e.button === 2 && !selected.has(entry.path)) selection.select(entry)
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
                <ContextMenu.Item
                  className={menuItemClass}
                  disabled={selectedEntries.length !== 1 || selectedEntries[0]!.isDir}
                  onSelect={() => void editLocally(connId, selectedEntries[0]!.path, withSudo)}
                  data-testid="sftp-edit-locally"
                >
                  <PenLine size={14} /> {t('Edit in local program')}
                </ContextMenu.Item>
                <ContextMenu.Item className={menuItemClass} onSelect={() => void download(selectedEntries)}>
                  <Download size={14} /> {t('Download …')}
                </ContextMenu.Item>
                <ContextMenu.Item className={menuItemClass} disabled={selectedEntries.length !== 1} onSelect={() => void rename(selectedEntries[0]!)}>
                  <TextCursorInput size={14} /> {t('Rename')} <Kbd>F2</Kbd>
                </ContextMenu.Item>
                <ContextMenu.Item
                  className={menuItemClass}
                  onSelect={() => void changePermissions(connId, selectedEntries, withSudo).then((ok) => {
                      if (ok && path) void load(path, { keepSelection: true })
                    })}
                  data-testid="sftp-permissions"
                >
                  <LockKeyhole size={14} /> {t('Permissions …')}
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
      {sudo.dialogs}
    </div>
  )
}

