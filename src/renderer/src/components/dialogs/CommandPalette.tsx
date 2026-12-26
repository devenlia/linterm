import * as Dialog from '@radix-ui/react-dialog'
import { Columns2, FolderTree, PanelLeft, Plus, Rows2, Search, Settings as SettingsIcon, Settings2, SquareTerminal, Zap, Link2, KeyRound, Keyboard, Maximize2, PlugZap, RadioTower, Undo2, Cable } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { allSessions, folderPath } from '@shared/tree'
import { sessionStatuses } from '@shared/connStatus'
import { oneOffId, parseTarget } from '@shared/oneOff'
import { RECENT_MAX } from '@shared/workspace'
import { restoreFocusAfterDialog } from '@/lib/focus'
import { provides } from '@/lib/provides'
import { enterFullscreen, fullScreenShortcut } from '@/lib/fullscreen'
import { reopenTabShortcut } from '@/lib/shortcuts'
import { sendCtrlAltDel, sendSavedPassword } from '@/lib/sessionActions'
import { cn, fuzzyScore, shortcutLabel } from '@/lib/util'
import { useActions } from '@/stores/actions'
import { isBlocked } from '@/stores/policy'
import { useDialogs } from '@/stores/dialogs'
import { useLocalShells } from '@/stores/localShells'
import { useCombinedTree } from '@/stores/shared'
import { useSessions } from '@/stores/sessions'
import { sessionTarget, useSettings } from '@/stores/settings'
import { canBroadcast, useBroadcast } from '@/stores/broadcast'
import { activeConn, activeIsFiles, activeTermId, useTabs, isDesktop } from '@/stores/tabs'
import { useWorkspace } from '@/stores/workspace'
import { DialogExit, StatusDot } from '../ui'
import { SessionIcon } from '../ui/SessionIcon'
import { portLabel } from '@shared/serial'
import { openSerialPort, useSerialPorts } from '@/stores/serialPorts'
import { t, tk } from '@shared/i18n'

interface Item {
  id: string
  title: string
  subtitle?: string
  icon: ReactNode
  hint?: string
  /** Session with an open connection */
  connected?: boolean
  run: () => void
  score: number
  section: 'Recent' | 'Sessions' | 'Commands' | 'Actions'
}

const SECTION_LABEL = { Recent: tk('Recently used'), Sessions: tk('Sessions'), Commands: tk('Commands'), Actions: tk('Actions') }

export function CommandPalette() {
  const open = useDialogs((s) => s.paletteOpen)
  const setOpen = useDialogs((s) => s.setPaletteOpen)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay data-dialog-overlay className="animate-fade fixed inset-0 z-50 bg-[var(--backdrop)]" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={restoreFocusAfterDialog}
          className="animate-pop fixed top-[14vh] left-1/2 z-50 flex max-h-[60vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-elevated shadow-[var(--shadow-sheet)]"
        >
          <DialogExit />
          <Dialog.Title className="sr-only">{t('Command palette')}</Dialog.Title>
          {open && <PaletteBody onClose={() => setOpen(false)} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const tree = useCombinedTree(useSessions((s) => s.tree))
  const recent = useWorkspace((s) => s.data.recent)
  const split = useDialogs((s) => s.paletteSplit)
  const actionDefs = useActions((s) => s.actions)
  const shells = useLocalShells((s) => s.shells)
  const ports = useSerialPorts((s) => s.ports)
  const conns = useTabs((s) => s.conns)
  const connected = useMemo(() => new Set([...sessionStatuses(Object.values(conns))].filter(([, status]) => status === 'ready').map(([id]) => id)), [conns])

  const items = useMemo(() => {
    const run = (fn: () => void) => () => {
      onClose()
      fn()
    }
    const allItems: Item[] = allSessions(tree).map((s) => {
      const path = folderPath(tree, s.id)
      const target = sessionTarget(s.config)
      const score = query ? Math.max(fuzzyScore(s.name, query), fuzzyScore(target, query) - 5, fuzzyScore([...path, s.name].join(' '), query) - 10) : 0
      return {
        id: s.id,
        section: 'Sessions',
        title: s.name,
        subtitle: [path.join(' / '), target].filter(Boolean).join('  ·  '),
        icon: <SessionIcon config={s.config} size={16} />,
        connected: connected.has(s.id),
        run: run(() => (split ? useTabs.getState().split(split, { type: 'session', sessionId: s.id }) : useTabs.getState().openSession(s.id))),
        score
      }
    })

    // Without a search, the sessions used last come first
    const recentItems = query
      ? []
      : recent.flatMap((id) => allItems.filter((i) => i.id === id)).slice(0, RECENT_MAX).map((i): Item => ({ ...i, section: 'Recent' }))
    const sessionItems = [...recentItems, ...allItems.filter((i) => !recentItems.some((r) => r.id === i.id))]

    if (split) {
      // Auswahl für eine neue Gruppe: Sessions plus „gleiche Verbindung“ / „lokal“
      const extra: Item[] = [
        { id: 'same', section: 'Commands', title: t('Same connection'), icon: <Link2 size={15} />, run: run(() => useTabs.getState().split(split, { type: 'same' })), score: query ? fuzzyScore(t('Same connection'), query) : 0 },
        ...(provides('localTerminal')
          ? [{ id: 'local', section: 'Commands' as const, title: t('Local terminal'), icon: <SquareTerminal size={15} />, run: run(() => useTabs.getState().split(split, { type: 'local' })), score: query ? fuzzyScore(t('Local terminal'), query) : 0 }]
          : [])
      ]
      const shellItems: Item[] = shells.length > 1 ? shells.map((sh) => {
        const title = t('Local terminal with {shell}', { shell: sh.label })
        return { id: `local:${sh.id}`, section: 'Commands', title, icon: <SquareTerminal size={15} />, run: run(() => useTabs.getState().split(split, { type: 'local', shell: sh.id })), score: query ? fuzzyScore(title, query) : 0 }
      }) : []
      const list = [...sessionItems, ...extra, ...shellItems]
      return query ? list.filter((i) => i.score >= 0).sort((a, b) => b.score - a.score).slice(0, 50) : list.slice(0, 60)
    }

    const hasTerm = !!activeTermId()
    const active = activeConn()
    const desktop = active && isDesktop(active) ? active : undefined
    const actions: Item[] = [
      ...(provides('localTerminal') ? [{ id: 'local', title: t('Open local terminal'), icon: <SquareTerminal size={15} />, hint: shortcutLabel('L'), run: run(() => useTabs.getState().openLocal()) }] : []),
      ...(shells.length > 1
        ? shells.map((sh) => ({
            id: `local:${sh.id}`,
            title: t('Open local terminal with {shell}', { shell: sh.label }),
            icon: <SquareTerminal size={15} />,
            run: run(() => useTabs.getState().openLocal(undefined, sh.id))
          }))
        : []),
      ...ports.map((port) => ({
        id: `serial:${port.path}`,
        title: t('Open serial port {port}', { port: portLabel(port.path) }),
        subtitle: port.name || undefined,
        icon: <Cable size={15} />,
        run: run(() => openSerialPort(port))
      })),
      ...(provides('personalSessions')
        ? [{ id: 'new', title: t('New session …'), icon: <Plus size={15} />, hint: shortcutLabel('N'), run: run(() => useDialogs.getState().openSessionEditor({ mode: 'create', parentId: null })) }]
        : []),
      { id: 'sidebar', title: t('Toggle sidebar'), icon: <PanelLeft size={15} />, hint: shortcutLabel('B'), run: run(() => useSettings.getState().update({ sidebarVisible: !useSettings.getState().settings.sidebarVisible })) },
      { id: 'settings', title: t('Settings'), icon: <SettingsIcon size={15} />, run: run(() => useDialogs.getState().setSettingsOpen(true)) },
      ...(hasTerm
        ? [
            { id: 'split-h', title: t('Split right (same connection)'), icon: <Columns2 size={15} />, hint: shortcutLabel('D'), run: run(() => useTabs.getState().split('horizontal')) },
            { id: 'split-v', title: t('Split down (same connection)'), icon: <Rows2 size={15} />, hint: shortcutLabel('E'), run: run(() => useTabs.getState().split('vertical')) },
            ...(canBroadcast()
              ? [
                  {
                    id: 'broadcast',
                    title: useBroadcast.getState().on ? t('Stop sending input to all terminals') : t('Send input to all terminals'),
                    icon: <RadioTower size={15} />,
                    run: run(() => useBroadcast.getState().setOn(!useBroadcast.getState().on))
                  }
                ]
              : []),
            { id: 'fullscreen', title: t('Full screen'), icon: <Maximize2 size={15} />, hint: fullScreenShortcut(), run: run(() => void enterFullscreen()) },
            ...(activeConn()?.kind === 'ssh' && !activeIsFiles()
              ? [
                  { id: 'sftp', title: t('Toggle files (SFTP)'), icon: <FolderTree size={15} />, hint: shortcutLabel('O'), run: run(() => useTabs.getState().toggleSftp()) },
                  ...(provides('savedPasswords')
                    ? [{ id: 'send-password', title: t('Send saved password'), icon: <KeyRound size={15} />, hint: shortcutLabel('S'), run: run(() => void sendSavedPassword()) }]
                    : [])
                ]
              : []),
            ...(desktop?.status === 'ready'
              ? [{ id: 'ctrl-alt-del', title: t('Send Ctrl+Alt+Del'), icon: <Keyboard size={15} />, hint: desktop.kind === 'rdp' ? t('Ctrl+Alt+End') : undefined, run: run(() => sendCtrlAltDel()) }]
              : [])
          ]
        : []),
      ...(useTabs.getState().closed.length > 0
        ? [{ id: 'reopen', title: t('Reopen closed tab'), icon: <Undo2 size={15} />, hint: reopenTabShortcut(), run: run(() => useTabs.getState().reopenClosed()) }]
        : []),
      ...(provides('actions') ? [{ id: 'actions', title: t('Manage actions …'), icon: <Settings2 size={15} />, run: run(() => useDialogs.getState().openActionsManager()) }] : [])
    ].map((a) => ({ ...a, section: 'Commands' as const, score: query ? fuzzyScore(a.title, query) : 0 }))

    // Aktionen (Skripte) auf dem aktiven SSH-Tab
    const termId = activeTermId()
    const conn = activeConn()
    const actionItems: Item[] =
      termId && conn?.kind === 'ssh' && !conn.filesOnly && provides('actions') && !isBlocked('actions')
        ? actionDefs.map((a) => ({
            id: `action:${a.id}`,
            section: 'Actions' as const,
            title: `${a.name || t('Untitled')} → ${conn.label}`,
            subtitle: a.description || undefined,
            icon: <Zap size={15} />,
            run: run(() => useDialogs.getState().setRunAction({ actionId: a.id, target: { kind: 'term', termId } })),
            score: query ? fuzzyScore(a.name, query) : 0
          }))
        : []

    const quick = provides('personalSessions') ? parseTarget(query) : null
    const onceId = quick && oneOffId(quick)
    const quickItems: Item[] = quick
      ? [
          ...(onceId
            ? [
                {
                  id: 'connect-once',
                  section: 'Commands' as const,
                  title: t('Connect to {target}', { target: query.trim() }),
                  subtitle: t('Once, without saving a session'),
                  icon: <PlugZap size={15} />,
                  score: 2001,
                  run: run(() => useTabs.getState().openSession(onceId))
                }
              ]
            : []),
          {
            id: 'quick',
            section: 'Commands',
            title: t('Create new session for {target} …', { target: query.trim() }),
            icon: <Plus size={15} />,
            score: 2000,
            run: run(() =>
              useDialogs.getState().openSessionEditor({
                mode: 'create',
                parentId: null,
                prefill: { host: quick.host, username: quick.username || undefined, port: quick.port }
              })
            )
          }
        ]
      : []

    const all = [...sessionItems, ...actionItems, ...actions, ...quickItems]
    if (!query) return [...sessionItems.slice(0, 50), ...actionItems, ...actions]
    return all.filter((i) => i.score >= 0).sort((a, b) => b.score - a.score).slice(0, 50)
  }, [tree, query, onClose, split, actionDefs, shells, ports, recent, connected])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [index])

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search size={16} className="text-fg-3" />
        <input
          autoFocus
          value={query}
          spellCheck={false}
          placeholder={split ? (split === 'horizontal' ? t('New group on the right with …') : t('New group below with …')) : provides('personalSessions') ? t('Search sessions or enter user@host …') : t('Search sessions …')}
          data-testid="palette-input"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => Math.min(items.length - 1, i + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => Math.max(0, i - 1))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              items[index]?.run()
            }
          }}
          className="h-12 flex-1 bg-transparent text-[15px] placeholder:text-fg-3 focus-visible:shadow-none"
        />
      </div>
      <div ref={listRef} className="overflow-y-auto p-1.5">
        {items.length === 0 && <div className="px-3 py-6 text-center text-[13px] text-fg-3">{t('No results')}</div>}
        {items.map((item, i) => {
          const showHeader = i === 0 || items[i - 1]!.section !== item.section
          return (
            <div key={item.id}>
              {showHeader && <div className="px-3 pt-2 pb-1 text-xs font-semibold text-fg-2">{t(SECTION_LABEL[item.section])}</div>}
              <button
                type="button"
                data-index={i}
                onMouseMove={() => setIndex(i)}
                onClick={item.run}
                className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left', i === index && 'bg-selected')}
              >
                <span className="flex w-4 shrink-0 justify-center text-fg-2">{item.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{item.title}</span>
                  {item.subtitle && <span className="block truncate text-xs text-fg-3">{item.subtitle}</span>}
                </span>
                {item.connected && (
                  <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-3">
                    {t('Connected')} <StatusDot status="ready" />
                  </span>
                )}
                {item.hint && <span className="text-xs text-fg-3">{item.hint}</span>}
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}
