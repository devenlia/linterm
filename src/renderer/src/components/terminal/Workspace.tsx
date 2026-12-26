import { Group as PanelGroup, Panel, Separator } from 'react-resizable-panels'
import { Laptop, Plus, RadioTower, Search, SquareTerminal } from 'lucide-react'
import logo from '@/assets/logo.png'
import { useState } from 'react'
import { paneIds, type PaneLayout } from '@shared/layout'
import { formatAgo } from '@shared/relativeTime'
import { allSessions, folderPath } from '@shared/tree'
import { RECENT_MAX } from '@shared/workspace'
import { appName } from '@/lib/appName'
import { provides } from '@/lib/provides'
import { startHorizontalDrag } from '@/lib/hooks'
import { paletteShortcut } from '@/lib/shortcuts'
import { cn } from '@/lib/util'
import { useBroadcast, visibleShells } from '@/stores/broadcast'
import { useDialogs } from '@/stores/dialogs'
import { useCombinedTree } from '@/stores/shared'
import { useSessions } from '@/stores/sessions'
import { sessionTarget, useUserAtHost, useSettings } from '@/stores/settings'
import { activeConn, activeIsFiles, useTabs } from '@/stores/tabs'
import { useWorkspace } from '@/stores/workspace'
import { SftpPanel } from '../sftp/SftpPanel'
import { Button } from '../ui'
import { SessionIcon } from '../ui/SessionIcon'
import { DragGhost, GroupView } from './GroupView'
import { t } from '@shared/i18n'

export function Workspace() {
  const layout = useTabs((s) => s.layout)
  // File tabs show the files themselves
  const sftpOpen = useTabs((s) => s.sftpOpen && !activeIsFiles(s))
  // SFTP folgt dem aktiven Terminal (nur SSH)
  const connId = useTabs((s) => activeConn(s)?.id)
  const sftpWidth = useSettings((s) => s.settings.sftpWidth)
  const sftpRight = useSettings((s) => s.settings.sftpPosition === 'right')
  const update = useSettings((s) => s.update)
  const [liveWidth, setLiveWidth] = useState<number | null>(null)

  if (!layout) return <div className="relative min-h-0 flex-1"><EmptyState /></div>
  const multi = paneIds(layout).length > 1

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <BroadcastBar />
        <div className="relative min-h-0 flex-1">
          <LayoutNode node={layout} multi={multi} />
        </div>
      </div>
      {sftpOpen && sftpRight && connId && (
        <div className="relative flex shrink-0 border-l border-line" style={{ width: liveWidth ?? sftpWidth }}>
          <div
            className="absolute top-0 -left-[3px] z-10 h-full w-[6px] cursor-col-resize"
            onPointerDown={(e) =>
              startHorizontalDrag(e, sftpWidth, setLiveWidth, (w) => {
                setLiveWidth(null)
                update({ sftpWidth: w })
              }, { min: 220, max: 900, invert: true })
            }
          />
          <SftpPanel key={connId} connId={connId} />
        </div>
      )}
      <DragGhost />
    </div>
  )
}

/** Shown as long as input goes to several terminals, also in full screen */
function BroadcastBar() {
  const on = useBroadcast((s) => s.on)
  const excluded = useBroadcast((s) => s.excluded)
  const count = useTabs((s) => (on ? visibleShells(s).filter((id) => !excluded.has(id)).length : 0))
  if (!on) return null
  return (
    <div role="status" className="flex h-8 shrink-0 items-center gap-2 border-b border-line bg-warning/20 px-3 text-xs text-fg" data-testid="broadcast-bar">
      <RadioTower size={14} className="shrink-0 text-warning" />
      <span className="min-w-0 flex-1 truncate">{t('Input is sent to {count} terminals, including passwords and pasted text.', { count })}</span>
      <Button size="sm" onClick={() => useBroadcast.getState().setOn(false)} data-testid="broadcast-stop">
        {t('Stop')}
      </Button>
    </div>
  )
}

function LayoutNode({ node, multi }: { node: PaneLayout; multi: boolean }) {
  const group = useTabs((s) => (node.type === 'pane' ? s.groups[node.id] : undefined))
  if (node.type === 'pane') return group ? <GroupView group={group} multi={multi} /> : null
  const horizontal = node.direction === 'horizontal'
  const [a, b] = node.children
  return (
    <PanelGroup orientation={node.direction} id={node.id} className="h-full w-full">
      <Panel id={`${node.id}-a`} minSize="10%" defaultSize="50%">
        <LayoutNode key={a.id} node={a} multi={multi} />
      </Panel>
      <Separator
        className={cn(
          'group relative flex shrink-0 items-center justify-center bg-transparent',
          horizontal ? 'w-[5px] cursor-col-resize' : 'h-[5px] cursor-row-resize'
        )}
      >
        <span
          className={cn(
            'bg-line transition-colors group-hover:bg-accent group-data-[separator=active]:bg-accent',
            horizontal ? 'h-full w-px' : 'h-px w-full'
          )}
        />
      </Separator>
      <Panel id={`${node.id}-b`} minSize="10%" defaultSize="50%">
        <LayoutNode key={b.id} node={b} multi={multi} />
      </Panel>
    </PanelGroup>
  )
}

function EmptyState() {
  const tree = useCombinedTree(useSessions((s) => s.tree))
  const recent = useWorkspace((s) => s.data.recent)
  const recentAt = useWorkspace((s) => s.data.recentAt)
  const all = allSessions(tree)
  const used = recent.flatMap((id) => all.filter((s) => s.id === id)).slice(0, RECENT_MAX)
  // Nothing opened yet: the first sessions of the tree
  const sessions = used.length > 0 ? used : all.slice(0, RECENT_MAX)
  const userAt = useUserAtHost()
  const { openSessionEditor, setPaletteOpen } = useDialogs.getState()

  return (
    <div className="flex h-full items-center justify-center bg-content p-8" data-testid="empty-state">
      <div className={cn('flex w-full flex-col items-center text-center', sessions.length === 0 ? 'max-w-md' : 'max-w-[540px]')}>
        <img src={logo} alt="" width={88} height={88} className="mb-3 select-none" draggable={false} />
        {sessions.length === 0 ? (
          <>
            <h1 className="text-lg font-semibold">{t('Welcome to {name}', { name: appName })}</h1>
            <p className="mt-1 text-[13px] text-fg-2">
              {provides('personalSessions')
                ? t('Create your first SSH session to get started. Sessions can be organized into folders using drag and drop.')
                : t('No sessions have been shared with you.')}
            </p>
            <div className="mt-5 flex gap-2">
              {provides('personalSessions') && (
                <Button variant="primary" onClick={() => openSessionEditor({ mode: 'create', parentId: null })} data-testid="empty-new-session">
                  <Plus size={14} /> {t('New session')}
                </Button>
              )}
              {provides('localTerminal') && (
                <Button onClick={() => useTabs.getState().openLocal()} data-testid="empty-local">
                  <SquareTerminal size={14} /> {t('Local terminal')}
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              data-testid="empty-search"
              className="mt-4 flex h-11 w-full items-center gap-2.5 rounded-xl border border-line-strong bg-elevated px-3.5 text-left text-sm text-fg-3 transition-colors hover:border-accent"
            >
              <Search size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{provides('personalSessions') ? t('Search sessions or enter user@host …') : t('Search sessions …')}</span>
              <span className="shrink-0 text-xs">{paletteShortcut()}</span>
            </button>
            <h2 className="mt-6 mb-1 w-full px-3 text-left text-xs font-semibold text-fg-2">{used.length > 0 ? t('Recently used') : t('Sessions')}</h2>
            <div className="flex w-full flex-col" data-testid="empty-sessions">
              {sessions.map((s) => {
                const target = sessionTarget(s.config, userAt)
                const at = recentAt?.[s.id]
                return (
                  <button
                    key={s.id}
                    type="button"
                    title={target}
                    onClick={() => useTabs.getState().openSession(s.id)}
                    className="flex h-10 items-center gap-3 rounded-lg px-3 text-left transition-colors hover:bg-hover"
                  >
                    <SessionIcon config={s.config} size={16} />
                    <span className="max-w-[60%] shrink-0 truncate text-[13px] font-medium">{s.name}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-fg-3">{folderPath(tree, s.id).join(' / ') || target}</span>
                    {used.length > 0 && at !== undefined && <span className="shrink-0 text-xs text-fg-3">{formatAgo(at)}</span>}
                  </button>
                )
              })}
            </div>
            <div className="mt-4 flex w-full gap-1">
              {provides('personalSessions') && (
                <Button variant="ghost" onClick={() => openSessionEditor({ mode: 'create', parentId: null })}>
                  <Plus size={14} /> {t('New session …')}
                </Button>
              )}
              {provides('localTerminal') && (
                <Button variant="ghost" onClick={() => useTabs.getState().openLocal()} data-testid="empty-local">
                  <Laptop size={14} /> {t('Local terminal')}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
