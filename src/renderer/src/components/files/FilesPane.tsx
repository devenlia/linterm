import * as ContextMenu from '@radix-ui/react-context-menu'
import { ArrowLeftRight, Copy, Download, Eye, EyeOff, FilePen, Files, FolderPlus, Laptop, LockKeyhole, PanelLeft, PenLine, RefreshCw, Server, TextCursorInput, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Group as PanelGroup, Panel, Separator } from 'react-resizable-panels'
import { t } from '@shared/i18n'
import type { RemoteEntry, Result, TransferDirection } from '@shared/types'
import { LOCAL_BOOKMARKS } from '@shared/workspace'
import { changePermissions, copyFiles, deleteQuestion, editLocally, joinPath, parentOf, remoteCrumbs, resolveRemotePath, syncFolders, validName } from '@/lib/files'
import { provides } from '@/lib/provides'
import { useElementSize } from '@/lib/hooks'
import { api, cn } from '@/lib/util'
import { askSync, confirmDialog, textDialog } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { connOfTerm, useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { onTransferFinished } from '@/stores/transfers'
import { isSudoActive, SudoBadge, useSudo } from '../sftp/sudo'
import { TransferQueue } from '../sftp/Transfers'
import { TerminalPane } from '../terminal/TerminalPane'
import { Kbd, menuDangerClass, menuItemClass, menuSeparatorClass } from '../ui'
import { Bookmarks } from './Bookmarks'
import { useFileDrag, type DropTarget, type Side } from './drag'
import { FileList, type FileListHandle, type FileSource } from './FileList'

/** Below this width there is no room for two columns */
const TWO_PANES_MIN = 620
const RELOAD_DELAY_MS = 200

/** Tab with the files of a session. Until the connection is ready, the terminal shows login and messages. */
export function FilesPane({ termId, active, dimmed, glow }: { termId: string; active: boolean; dimmed: boolean; glow: boolean }) {
  const connId = useTabs((s) => connOfTerm(termId, s)?.id)
  const ready = useTabs((s) => connOfTerm(termId, s)?.status === 'ready')
  if (!connId || !ready) return <TerminalPane paneId={termId} active={active} dimmed={dimmed} glow={glow} />
  return <FilesView termId={termId} connId={connId} dimmed={dimmed} />
}

/** Folder shown last on this computer, per connection */
const localPaths = new Map<string, string>()

const localSource = (connId: string): FileSource => ({
  list: (path) => api.localFiles.list(path),
  home: async () => ({ ok: true, value: await api.localFiles.home() }),
  start: async () => {
    const last = localPaths.get(connId)
    return { ok: true, value: last ?? (await api.localFiles.home()) }
  },
  resolve: async (dir, input) => {
    if (input !== '~' && !/^~[\\/]/.test(input)) return /^([\\/]|[A-Za-z]:)/.test(input) ? input : `${dir}/${input}`
    return `${await api.localFiles.home()}/${input.slice(2)}`
  }
})

function remoteSource(connId: string, withSudo: ReturnType<typeof useSudo>['withSudo']): FileSource {
  const home = (): Promise<Result<string>> => api.sftp.home(connId)
  return {
    home,
    resolve: (dir, input) => resolveRemotePath(connId, dir, input),
    list: async (input, askSudo) => {
      const path = input.length > 1 ? input.replace(/\/+$/, '') || '/' : input
      const op = (): Promise<Result<RemoteEntry[]>> => api.sftp.list(connId, path)
      const r = await (askSudo ? withSudo(op) : op())
      return r.ok ? { ok: true, value: { path, parent: path === '/' ? null : parentOf(path), crumbs: remoteCrumbs(path), drives: [], entries: r.value } } : r
    },
    start: async () => {
      const conn = useTabs.getState().conns[connId]
      if (conn?.sftpPath) return { ok: true, value: conn.sftpPath }
      const base = await home()
      const startDir = conn && getSession(conn.sessionId)?.config.startDir
      if (!base.ok || !startDir) return base
      const path = (await resolveRemotePath(connId, base.value, startDir)) ?? base.value
      const r = await api.sftp.list(connId, path)
      if (r.ok) return { ok: true, value: path }
      toast.error(t('The start directory could not be opened'), r.error)
      return base
    }
  }
}

function FilesView({ termId, connId, dimmed }: { termId: string; connId: string; dimmed: boolean }) {
  const conn = useTabs((s) => s.conns[connId])
  const filesOnly = !!conn?.filesOnly
  const server = conn?.label ?? ''
  const showLocalSetting = useSettings((s) => s.settings.filesLocalPane) && provides('localFiles')
  const showHidden = useSettings((s) => s.settings.showHiddenFiles)
  const updateSettings = useSettings((s) => s.update)
  const viewRef = useRef<HTMLDivElement>(null)
  const { width } = useElementSize(viewRef)
  const wide = width >= TWO_PANES_MIN
  const showLocal = showLocalSetting && wide
  const [currentSide, setCurrentSide] = useState<Side>('remote')
  const current: Side = showLocal ? currentSide : 'remote'
  const local = useRef<FileListHandle>(null)
  const remote = useRef<FileListHandle>(null)
  const sudo = useSudo(connId)
  const { withSudo } = sudo

  const sources = useMemo(() => ({ local: localSource(connId), remote: remoteSource(connId, withSudo) }), [connId, withSudo])
  const rememberLocal = useCallback((path: string) => localPaths.set(connId, path), [connId])
  const rememberRemote = useCallback((path: string) => useTabs.getState().setSftpPath(connId, path), [connId])

  // The view replaces the terminal once the connection is ready: take over its keyboard focus
  useEffect(() => {
    const s = useTabs.getState()
    const group = s.activeGroupId ? s.groups[s.activeGroupId] : undefined
    if (group?.active === termId && (document.activeElement === document.body || document.activeElement === null)) remote.current?.focus()
  }, [termId])

  // Show new files after transfers; many small ones finish shortly after each other
  useEffect(() => {
    const timers: Partial<Record<Side, number>> = {}
    const reload = (side: Side): void => {
      timers[side] ??= window.setTimeout(() => {
        delete timers[side]
        ;(side === 'local' ? local : remote).current?.refresh()
      }, RELOAD_DELAY_MS)
    }
    const off = onTransferFinished((e) => {
      if (e.connId !== connId) return
      const side: Side = e.direction === 'upload' ? 'remote' : 'local'
      if ((side === 'local' ? local : remote).current?.path() === e.targetDir) reload(side)
    })
    // Files on this computer may have been changed in other programs
    const onWindowFocus = (): void => reload('local')
    window.addEventListener('focus', onWindowFocus)
    return () => {
      off()
      window.removeEventListener('focus', onWindowFocus)
      for (const id of Object.values(timers)) window.clearTimeout(id)
    }
  }, [connId])

  const copy = async (direction: TransferDirection, sourcesPaths: string[], targetDir: string | null): Promise<void> => {
    if (targetDir === null) return
    await copyFiles({ connId, direction, sources: sourcesPaths, targetDir, sudo, keepTimes: true })
  }
  const paths = (items: RemoteEntry[]): string[] => items.map((i) => i.path)
  const upload = (items: RemoteEntry[]): Promise<void> => copy('upload', paths(items), remote.current?.path() ?? null)
  const download = async (items: RemoteEntry[]): Promise<void> => {
    if (items.length > 0) await copy('download', paths(items), showLocal ? (local.current?.path() ?? null) : await api.dialog.pickDirectory())
  }
  const pickUpload = async (): Promise<void> => {
    const files = await api.dialog.pickFiles()
    if (files) await copy('upload', files, remote.current?.path() ?? null)
  }
  const onDrop = (items: RemoteEntry[], target: DropTarget): void => {
    const dir = target.folder?.path ?? (target.side === 'local' ? local : remote).current?.path() ?? null
    void copy(target.side === 'remote' ? 'upload' : 'download', paths(items), dir)
  }

  const askName = (req: { title: string; label: string; initial: string; confirmLabel: string; selectBaseName?: boolean }): Promise<string | null> => textDialog({ ...req, validate: validName })
  const mkdir = async (side: Side): Promise<void> => {
    const list = side === 'local' ? local : remote
    const dir = list.current?.path()
    if (!dir) return
    const name = await askName({ title: t('New folder'), label: t('Name'), initial: t('New folder'), confirmLabel: t('Create') })
    if (!name) return
    const r = side === 'local' ? await api.localFiles.mkdir(dir, name) : await withSudo(() => api.sftp.mkdir(connId, joinPath(dir, name)))
    if (!r.ok) toast.error(t('The folder could not be created'), r.error)
    list.current?.refresh()
  }
  const rename = async (side: Side, entry: RemoteEntry): Promise<void> => {
    const name = await askName({ title: t('Rename'), label: t('New name'), initial: entry.name, confirmLabel: t('Rename'), selectBaseName: !entry.isDir })
    if (!name || name === entry.name) return
    const r =
      side === 'local' ? await api.localFiles.rename(entry.path, name) : await withSudo(() => api.sftp.rename(connId, entry.path, joinPath(parentOf(entry.path), name)))
    if (!r.ok) toast.error(t('Renaming failed'), r.error)
    ;(side === 'local' ? local : remote).current?.refresh()
  }
  const removeRemote = async (items: RemoteEntry[]): Promise<void> => {
    if (!(await confirmDialog(deleteQuestion(items)))) return
    const r = await withSudo(() => api.sftp.remove(connId, paths(items)))
    if (!r.ok) toast.error(t('Deleting failed'), r.error)
    remote.current?.refresh()
  }
  const removeLocal = async (items: RemoteEntry[]): Promise<void> => {
    const ok = await confirmDialog({
      title: items.length === 1 ? t('Move “{name}” to the trash?', { name: items[0]!.name }) : t('Move {count} items to the trash?', { count: items.length }),
      confirmLabel: t('Move to trash'),
      danger: true
    })
    if (!ok) return
    const r = await api.localFiles.trash(paths(items))
    if (!r.ok) toast.error(t('Deleting failed'), r.error)
    local.current?.refresh()
  }

  /** Editor tab opened from the context menu: gets the focus once the menu has closed */
  const editorFromMenu = useRef<string | null>(null)
  const openInEditor = (entry: RemoteEntry): string | null => useTabs.getState().openEditor(connId, entry.path, isSudoActive(connId))
  const openRemote = (entry: RemoteEntry): void => {
    const action = useSettings.getState().settings.sftpFileAction
    if (action === 'download' || !provides('fileEditors')) void download([entry])
    // The accounts of SFTP sessions often cannot run commands, so a terminal editor would not start
    else if (action === 'local' || filesOnly) void editLocally(connId, entry.path, withSudo)
    else openInEditor(entry)
  }

  const compare = async (): Promise<void> => {
    const localDir = local.current?.path()
    const remoteDir = remote.current?.path()
    if (!localDir || !remoteDir) return
    const items = await askSync({ connId, server, localDir, remoteDir })
    if (!items) return
    await syncFolders(connId, localDir, remoteDir, items, sudo)
    local.current?.refresh()
    remote.current?.refresh()
  }

  const focusSide = (side: Side): void => {
    setCurrentSide(side)
    const s = useTabs.getState()
    const group = s.activeGroupId ? s.groups[s.activeGroupId] : undefined
    // Another part of a split view was active
    if (group?.active !== termId) s.activate(termId)
  }
  const switchSide = (): void => {
    if (showLocal) (current === 'local' ? remote : local).current?.focus()
  }

  const newFolderTool = (side: Side): { id: string; label: string; icon: ReactNode; onSelect: () => void } => ({
    id: 'mkdir',
    label: t('New folder'),
    icon: <FolderPlus size={15} />,
    onSelect: () => void mkdir(side)
  })

  const commonItems = (side: Side, list: RefObject<FileListHandle | null>): ReactNode => (
    <>
      <ContextMenu.Item className={menuItemClass} onSelect={() => void mkdir(side)}>
        <FolderPlus size={14} /> {t('New folder …')}
      </ContextMenu.Item>
      {showLocal && (
        <ContextMenu.Item className={menuItemClass} onSelect={() => void compare()}>
          <ArrowLeftRight size={14} /> {t('Compare folders …')}
        </ContextMenu.Item>
      )}
      <ContextMenu.Item className={menuItemClass} onSelect={() => list.current?.refresh()}>
        <RefreshCw size={14} /> {t('Refresh')}
      </ContextMenu.Item>
    </>
  )
  const itemActions = (side: Side, items: RemoteEntry[]): ReactNode => (
    <>
      <ContextMenu.Item className={menuItemClass} disabled={items.length !== 1} onSelect={() => void rename(side, items[0]!)}>
        <TextCursorInput size={14} /> {t('Rename')} <Kbd>F2</Kbd>
      </ContextMenu.Item>
      {side === 'remote' && (
        <ContextMenu.Item
          className={menuItemClass}
          onSelect={() => void changePermissions(connId, items, withSudo).then((ok) => ok && remote.current?.refresh())}
          data-testid="remote-permissions"
        >
          <LockKeyhole size={14} /> {t('Permissions …')}
        </ContextMenu.Item>
      )}
      <ContextMenu.Item className={menuItemClass} onSelect={() => void api.clipboard.writeText(paths(items).join('\n'))}>
        <Copy size={14} /> {t('Copy path')}
      </ContextMenu.Item>
      <ContextMenu.Separator className={menuSeparatorClass} />
    </>
  )

  const localMenu = (items: RemoteEntry[]): ReactNode => (
    <>
      {items.length > 0 && (
        <>
          <ContextMenu.Item className={menuItemClass} onSelect={() => void upload(items)} data-testid="local-copy">
            <Upload size={14} /> {t('Copy to the server')} <Kbd>F5</Kbd>
          </ContextMenu.Item>
          {itemActions('local', items)}
        </>
      )}
      {commonItems('local', local)}
      {items.length > 0 && (
        <>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={cn(menuItemClass, menuDangerClass)} onSelect={() => void removeLocal(items)}>
            <Trash2 size={14} /> {t('Move to trash')} <Kbd>{t('Del')}</Kbd>
          </ContextMenu.Item>
        </>
      )}
    </>
  )

  const remoteMenu = (items: RemoteEntry[]): ReactNode => {
    const oneFile = items.length === 1 && !items[0]!.isDir
    return (
      <>
        {items.length > 0 && (
          <>
            {provides('fileEditors') && (
              <ContextMenu.Item className={menuItemClass} disabled={!oneFile} onSelect={() => void editLocally(connId, items[0]!.path, withSudo)} data-testid="remote-edit-locally">
                <PenLine size={14} /> {t('Edit in local program')}
              </ContextMenu.Item>
            )}
            {!filesOnly && provides('fileEditors') && (
              <ContextMenu.Item className={menuItemClass} disabled={!oneFile} onSelect={() => (editorFromMenu.current = openInEditor(items[0]!))} data-testid="remote-open-editor">
                <FilePen size={14} /> {t('Open in terminal editor')}
              </ContextMenu.Item>
            )}
            <ContextMenu.Item className={menuItemClass} onSelect={() => void download(items)} data-testid="remote-copy">
              <Download size={14} /> {showLocal ? t('Copy to this computer') : t('Download …')} <Kbd>F5</Kbd>
            </ContextMenu.Item>
            {itemActions('remote', items)}
          </>
        )}
        <ContextMenu.Item
          className={menuItemClass}
          onSelect={() => void pickUpload()}
        >
          <Upload size={14} /> {t('Upload …')}
        </ContextMenu.Item>
        {commonItems('remote', remote)}
        {items.length > 0 && (
          <>
            <ContextMenu.Separator className={menuSeparatorClass} />
            <ContextMenu.Item className={cn(menuItemClass, menuDangerClass)} onSelect={() => void removeRemote(items)}>
              <Trash2 size={14} /> {t('Delete')} <Kbd>{t('Del')}</Kbd>
            </ContextMenu.Item>
          </>
        )}
      </>
    )
  }

  const localList = (
    <FileList
      ref={local}
      termId={termId}
      side="local"
      title={t('This computer')}
      icon={<Laptop size={15} />}
      source={sources.local}
      actions={{ open: (e) => void upload([e]), copy: (i) => void upload(i), rename: (e) => void rename('local', e), remove: (i) => void removeLocal(i) }}
      tools={[newFolderTool('local')]}
      badge={(path, open) => <Bookmarks owner={LOCAL_BOOKMARKS} path={path} onOpen={open} testId="local" />}
      menu={localMenu}
      current={current === 'local'}
      onFocus={() => focusSide('local')}
      onSwitch={switchSide}
      onPath={rememberLocal}
      onDrop={onDrop}
      canSudo={false}
    />
  )
  const remoteList = (
    <FileList
      ref={remote}
      termId={termId}
      side="remote"
      title={server}
      icon={<Server size={15} />}
      source={sources.remote}
      actions={{ open: openRemote, copy: (i) => void download(i), rename: (e) => void rename('remote', e), remove: (i) => void removeRemote(i) }}
      tools={[
        newFolderTool('remote'),
        ...(showLocal ? [{ id: 'compare', label: t('Compare folders …'), icon: <ArrowLeftRight size={15} />, onSelect: () => void compare() }] : []),
        {
          id: 'hidden',
          label: showHidden ? t('Hide hidden files') : t('Show hidden files'),
          icon: showHidden ? <Eye size={15} /> : <EyeOff size={15} />,
          active: showHidden,
          onSelect: () => updateSettings({ showHiddenFiles: !showHidden })
        },
        ...(provides('localFiles')
          ? [
              {
                id: 'local-pane',
                label: !wide ? t('Not enough space for the files of this computer') : showLocal ? t('Hide files of this computer') : t('Show files of this computer'),
                icon: <PanelLeft size={15} />,
                active: showLocal,
                disabled: !wide,
                onSelect: () => updateSettings({ filesLocalPane: !showLocalSetting })
              }
            ]
          : // Nothing to drag files from
            [{ id: 'upload', label: t('Upload …'), icon: <Upload size={15} />, onSelect: () => void pickUpload() }])
      ]}
      badge={(path, open) => (
        <>
          {sudo.active && path !== null && <SudoBadge sudo={sudo} onEnded={() => void remote.current?.open(path, { askSudo: false })} />}
          <Bookmarks owner={conn?.sessionId ?? connId} path={path} onOpen={open} testId="remote" />
        </>
      )}
      menu={remoteMenu}
      onMenuClosed={(e) => {
        const editor = editorFromMenu.current
        editorFromMenu.current = null
        if (!editor) return
        // Keyboard input belongs to the editor, not to the file list
        e.preventDefault()
        useTabs.getState().activate(editor)
      }}
      current={current === 'remote'}
      onFocus={() => focusSide('remote')}
      onSwitch={switchSide}
      onPath={rememberRemote}
      onDrop={onDrop}
      onDropFiles={(files, dir) => void copy('upload', files, dir)}
      canSudo
    />
  )

  return (
    <div ref={viewRef} className="relative flex h-full w-full flex-col overflow-hidden bg-content" data-files-view={termId} data-testid="files-view">
      <div className="min-h-0 flex-1">
        <PanelGroup orientation="horizontal" id={`files-${termId}`} className="h-full w-full">
          {showLocal && (
            <Panel id="local" minSize="25%" defaultSize="50%">
              {localList}
            </Panel>
          )}
          {showLocal && (
            <Separator className="group relative flex w-[5px] shrink-0 cursor-col-resize items-center justify-center bg-transparent">
              <span className="h-full w-px bg-line transition-colors group-hover:bg-accent group-data-[separator=active]:bg-accent" />
            </Separator>
          )}
          <Panel id="remote" minSize="25%" defaultSize={showLocal ? '50%' : '100%'}>
            {remoteList}
          </Panel>
        </PanelGroup>
      </div>
      <TransferQueue connId={connId} />
      <FileDragGhost termId={termId} server={server} />
      {dimmed && <div className="pointer-events-none absolute inset-0 bg-black/[0.12]" />}
      {sudo.dialogs}
    </div>
  )
}

/** Follows the pointer and says what dropping here does */
function FileDragGhost({ termId, server }: { termId: string; server: string }) {
  const { source, target, x, y } = useFileDrag()
  if (source?.termId !== termId) return null
  const place = target?.folder?.name ?? (target?.side === 'remote' ? server : t('This computer'))
  const { items } = source
  const what = items.length === 1 ? items[0]!.name : t('{count} items', { count: items.length })
  return (
    <div
      className="pointer-events-none fixed z-[300] flex max-w-[320px] items-center gap-2 rounded-lg bg-elevated px-2.5 py-1.5 text-xs shadow-[var(--shadow-pop)]"
      style={{ left: Math.min(x + 12, window.innerWidth - 330), top: y + 12 }}
      data-testid="file-drag"
    >
      <Files size={14} className={cn('shrink-0', target ? 'text-accent' : 'text-fg-3')} />
      <span className="truncate">{target ? t('Copy {what} to “{place}”', { what, place }) : what}</span>
    </div>
  )
}
