import * as Dialog from '@radix-ui/react-dialog'
import { Columns2, FolderTree, PanelLeft, Plus, Rows2, Search, Settings as SettingsIcon, Settings2, SquareTerminal, Zap, Link2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { allSessions, folderPath } from '@shared/tree'
import { restoreFocusAfterDialog } from '@/lib/focus'
import { cn, fuzzyScore, SESSION_COLOR_HEX, shortcutLabel } from '@/lib/util'
import { useActions } from '@/stores/actions'
import { useDialogs } from '@/stores/dialogs'
import { useSessions } from '@/stores/sessions'
import { userAtHost, useSettings } from '@/stores/settings'
import { activeConn, activeTermId, useTabs } from '@/stores/tabs'

interface Item {
  id: string
  title: string
  subtitle?: string
  icon: ReactNode
  hint?: string
  run: () => void
  score: number
  section: 'Sessions' | 'Befehle' | 'Aktionen'
}

/** Erkennt "user@host[:port]" für Schnellverbindungen. */
function parseQuick(q: string): { username?: string; host: string; port?: number } | null {
  const m = /^(?:([^@\s]+)@)?([a-zA-Z0-9.\-_]+|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/.exec(q.trim())
  if (!m || !m[2] || (!m[1] && !m[2].includes('.') && !m[3])) return null
  const port = m[3] ? Number(m[3]) : undefined
  if (port !== undefined && (port < 1 || port > 65535)) return null
  return { username: m[1], host: m[2].replace(/^\[|\]$/g, ''), port }
}

export function CommandPalette() {
  const open = useDialogs((s) => s.paletteOpen)
  const setOpen = useDialogs((s) => s.setPaletteOpen)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade fixed inset-0 z-50 bg-[var(--backdrop)]" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={restoreFocusAfterDialog}
          className="animate-pop fixed top-[14vh] left-1/2 z-50 flex max-h-[60vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-elevated shadow-[var(--shadow-sheet)]"
        >
          <Dialog.Title className="sr-only">Befehlspalette</Dialog.Title>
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
  const tree = useSessions((s) => s.tree)
  const split = useDialogs((s) => s.paletteSplit)
  const actionDefs = useActions((s) => s.actions)

  const items = useMemo(() => {
    const run = (fn: () => void) => () => {
      onClose()
      fn()
    }
    const sessionItems: Item[] = allSessions(tree).map((s) => {
      const path = folderPath(tree, s.id)
      const target = userAtHost(s.config.username, s.config.host)
      const score = query ? Math.max(fuzzyScore(s.name, query), fuzzyScore(target, query) - 5, fuzzyScore([...path, s.name].join(' '), query) - 10) : 0
      return {
        id: s.id,
        section: 'Sessions',
        title: s.name,
        subtitle: [path.join(' / '), target].filter(Boolean).join('  ·  '),
        icon: <span className="h-3 w-3 rounded-full" style={{ background: SESSION_COLOR_HEX[s.config.color] ?? 'var(--text-3)' }} />,
        run: run(() => (split ? useTabs.getState().split(split, { type: 'session', sessionId: s.id }) : useTabs.getState().openSession(s.id))),
        score
      }
    })

    if (split) {
      // Auswahl für eine neue Gruppe: Sessions plus „gleiche Verbindung“ / „lokal“
      const extra: Item[] = [
        { id: 'same', section: 'Befehle', title: 'Gleiche Verbindung', icon: <Link2 size={15} />, run: run(() => useTabs.getState().split(split, { type: 'same' })), score: query ? fuzzyScore('Gleiche Verbindung', query) : 0 },
        { id: 'local', section: 'Befehle', title: 'Lokales Terminal', icon: <SquareTerminal size={15} />, run: run(() => useTabs.getState().split(split, { type: 'local' })), score: query ? fuzzyScore('Lokales Terminal', query) : 0 }
      ]
      const list = [...sessionItems, ...extra]
      return query ? list.filter((i) => i.score >= 0).sort((a, b) => b.score - a.score).slice(0, 50) : list.slice(0, 60)
    }

    const hasTerm = !!activeTermId()
    const actions: Item[] = [
      { id: 'local', title: 'Lokales Terminal öffnen', icon: <SquareTerminal size={15} />, hint: shortcutLabel('L'), run: run(() => useTabs.getState().openLocal()) },
      { id: 'new', title: 'Neue Session …', icon: <Plus size={15} />, hint: shortcutLabel('N'), run: run(() => useDialogs.getState().openSessionEditor({ mode: 'create', parentId: null })) },
      { id: 'sidebar', title: 'Seitenleiste ein-/ausblenden', icon: <PanelLeft size={15} />, hint: shortcutLabel('B'), run: run(() => useSettings.getState().update({ sidebarVisible: !useSettings.getState().settings.sidebarVisible })) },
      { id: 'settings', title: 'Einstellungen', icon: <SettingsIcon size={15} />, run: run(() => useDialogs.getState().setSettingsOpen(true)) },
      ...(hasTerm
        ? [
            { id: 'split-h', title: 'Rechts teilen (gleiche Verbindung)', icon: <Columns2 size={15} />, hint: shortcutLabel('D'), run: run(() => useTabs.getState().split('horizontal')) },
            { id: 'split-v', title: 'Unten teilen (gleiche Verbindung)', icon: <Rows2 size={15} />, hint: shortcutLabel('E'), run: run(() => useTabs.getState().split('vertical')) },
            ...(activeConn()?.kind === 'ssh'
              ? [{ id: 'sftp', title: 'Dateien (SFTP) ein-/ausblenden', icon: <FolderTree size={15} />, hint: shortcutLabel('O'), run: run(() => useTabs.getState().toggleSftp()) }]
              : [])
          ]
        : []),
      { id: 'actions', title: 'Aktionen verwalten …', icon: <Settings2 size={15} />, run: run(() => useDialogs.getState().openActionsManager()) }
    ].map((a) => ({ ...a, section: 'Befehle' as const, score: query ? fuzzyScore(a.title, query) : 0 }))

    // Aktionen (Skripte) auf dem aktiven SSH-Tab
    const termId = activeTermId()
    const conn = activeConn()
    const actionItems: Item[] =
      termId && conn?.kind === 'ssh'
        ? actionDefs.map((a) => ({
            id: `action:${a.id}`,
            section: 'Aktionen' as const,
            title: `${a.name || 'Ohne Namen'} → ${conn.label}`,
            subtitle: a.description || undefined,
            icon: <Zap size={15} />,
            run: run(() => useDialogs.getState().setRunAction({ actionId: a.id, target: { kind: 'term', termId } })),
            score: query ? fuzzyScore(a.name, query) : 0
          }))
        : []

    const quick = parseQuick(query)
    const quickItems: Item[] = quick
      ? [
          {
            id: 'quick',
            section: 'Befehle',
            title: `Neue Session für ${query.trim()} anlegen …`,
            icon: <Zap size={15} />,
            score: 2000,
            run: run(() =>
              useDialogs.getState().openSessionEditor({
                mode: 'create',
                parentId: null,
                prefill: { host: quick.host, username: quick.username, port: quick.port }
              })
            )
          }
        ]
      : []

    const all = [...sessionItems, ...actionItems, ...actions, ...quickItems]
    if (!query) return [...sessionItems.slice(0, 50), ...actionItems, ...actions]
    return all.filter((i) => i.score >= 0).sort((a, b) => b.score - a.score).slice(0, 50)
  }, [tree, query, onClose, split, actionDefs])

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
          placeholder={split ? (split === 'horizontal' ? 'Neue Gruppe rechts mit …' : 'Neue Gruppe unten mit …') : 'Session suchen oder benutzer@host eingeben …'}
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
          className="h-12 flex-1 bg-transparent text-[15px] placeholder:text-fg-3"
        />
      </div>
      <div ref={listRef} className="overflow-y-auto p-1.5">
        {items.length === 0 && <div className="px-3 py-6 text-center text-[13px] text-fg-3">Keine Treffer</div>}
        {items.map((item, i) => {
          const showHeader = i === 0 || items[i - 1]!.section !== item.section
          return (
            <div key={item.id}>
              {showHeader && <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-fg-3 uppercase">{item.section}</div>}
              <button
                type="button"
                data-index={i}
                onMouseMove={() => setIndex(i)}
                onClick={item.run}
                className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left', i === index ? 'bg-accent text-accent-fg' : '')}
              >
                <span className={cn('flex w-4 shrink-0 justify-center', i === index ? 'text-accent-fg' : 'text-fg-2')}>{item.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{item.title}</span>
                  {item.subtitle && <span className={cn('block truncate text-xs', i === index ? 'text-accent-fg/80' : 'text-fg-3')}>{item.subtitle}</span>}
                </span>
                {item.hint && <span className={cn('text-xs', i === index ? 'text-accent-fg/80' : 'text-fg-3')}>{item.hint}</span>}
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}
