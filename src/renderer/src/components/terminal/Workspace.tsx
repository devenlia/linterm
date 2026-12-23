import { Group as PanelGroup, Panel, Separator } from 'react-resizable-panels'
import { Plus, RadioTower, SquareTerminal } from 'lucide-react'
import logo from '@/assets/logo.png'
import { useState } from 'react'
import { paneIds, type PaneLayout } from '@shared/layout'
import { allSessions } from '@shared/tree'
import { startHorizontalDrag } from '@/lib/hooks'
import { cn, SESSION_COLOR_HEX, shortcutLabel } from '@/lib/util'
import { useBroadcast, visibleShells } from '@/stores/broadcast'
import { useDialogs } from '@/stores/dialogs'
import { useCombinedTree } from '@/stores/shared'
import { useSessions } from '@/stores/sessions'
import { useUserAtHost, useSettings } from '@/stores/settings'
import { activeConn, useTabs } from '@/stores/tabs'
import { SftpPanel } from '../sftp/SftpPanel'
import { Button } from '../ui'
import { DragGhost, GroupView } from './GroupView'
import { t } from '@shared/i18n'

export function Workspace() {
  const layout = useTabs((s) => s.layout)
  const sftpOpen = useTabs((s) => s.sftpOpen)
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
  const sessions = allSessions(tree).slice(0, 6)
  const userAt = useUserAtHost()
  const { openSessionEditor, setPaletteOpen } = useDialogs.getState()

  return (
    <div className="flex h-full items-center justify-center bg-content p-8" data-testid="empty-state">
      <div className="flex max-w-md flex-col items-center text-center">
        <img src={logo} alt="" width={88} height={88} className="mb-3 select-none" draggable={false} />
        {sessions.length === 0 ? (
          <>
            <h1 className="text-lg font-semibold">{t('Welcome to LinTerm')}</h1>
            <p className="mt-1 text-[13px] text-fg-2">{t('Create your first SSH session to get started. Sessions can be organized into folders using drag and drop.')}</p>
            <div className="mt-5 flex gap-2">
              <Button variant="primary" onClick={() => openSessionEditor({ mode: 'create', parentId: null })} data-testid="empty-new-session">
                <Plus size={14} /> {t('New session')}
              </Button>
              <Button onClick={() => useTabs.getState().openLocal()} data-testid="empty-local">
                <SquareTerminal size={14} /> {t('Local terminal')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold">{t('No active connection')}</h1>
            <p className="mt-1 text-[13px] text-fg-2">
              {t('Double-click a session in the sidebar or press')} <span className="font-medium text-fg">{shortcutLabel('T')}</span>.
            </p>
            <div className="mt-5 grid w-full grid-cols-2 gap-2">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => useTabs.getState().openSession(s.id)}
                  className="flex items-center gap-2.5 rounded-lg bg-elevated p-2.5 text-left shadow-[0_0_0_0.5px_var(--border-strong)] transition-colors hover:bg-hover"
                >
                  <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: SESSION_COLOR_HEX[s.config.color] ?? 'var(--text-3)' }} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">{s.name}</span>
                    <span className="block truncate text-xs text-fg-3">
                      {userAt(s.config.username, s.config.host, s.config.protocol, s.config.credential)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Button variant="ghost" onClick={() => setPaletteOpen(true)}>
                {t('Search all sessions …')}
              </Button>
              <Button variant="ghost" onClick={() => useTabs.getState().openLocal()} data-testid="empty-local">
                <SquareTerminal size={14} /> {t('Local terminal')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
