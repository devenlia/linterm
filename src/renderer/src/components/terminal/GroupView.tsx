import * as ContextMenu from '@radix-ui/react-context-menu'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Columns2, Copy, FilePen, Files, KeyRound, Laptop, Loader2, Monitor, Pin, PinOff, Plus, RadioTower, RotateCw, Server, SquareTerminal, Terminal, TextCursorInput, Undo2, Unplug, X } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { restoreFocusAfterDialog } from '@/lib/focus'
import { provides } from '@/lib/provides'
import { motionAllowed, setLength, slideFrom } from '@/lib/motion'
import { useFullscreen } from '@/lib/fullscreen'
import { useTabsInTopBar, useTopBar } from '@/lib/topBar'
import { closeTabShortcut, reopenTabShortcut } from '@/lib/shortcuts'
import { isDarkTheme, resolveTerminalTheme } from '@/lib/terminalThemes'
import { cn, rdpTabColor, shortcutLabel, tabColor, tabEdgeColor } from '@/lib/util'
import { useBroadcast, useReceivesInput, visibleShells } from '@/stores/broadcast'
import { textDialog, useDialogs } from '@/stores/dialogs'
import { useWaitsForLogin } from '@/stores/loginPrompts'
import { useSettings } from '@/stores/settings'
import { useTabHeaders } from '@/stores/tabHeaders'
import { PROTOCOL_ICONS, PROTOCOL_NAMES } from '../ui/SessionIcon'
import { canDuplicate, connOfTerm, groupOf, isDesktop, termTitle, termTitleParts, termTooltip, useConnColor, useTabs, type DropSide, type Group } from '@/stores/tabs'
import { Kbd, menuContentClass, menuItemClass, menuSeparatorClass } from '../ui'
import { LocalShellSubmenu } from '../LocalShellSubmenu'
import { FilesPane } from '../files/FilesPane'
import { RdpPane } from './RdpPane'
import { VncPane } from './VncPane'
import { TerminalPane } from './TerminalPane'
import { t } from '@shared/i18n'
import { edgesOf } from '@shared/layout'
import { tabsToClose } from '@shared/tabGroup'
import { fittingTabs, TAB_MAX_WIDTH, TAB_MIN_WIDTH, topBarMinWidth, visibleTabs, widthAfterClose } from '@shared/tabStrip'
import { TAB_NAME_MAX } from '@shared/workspace'

/* ------------------------------------------------------------------ */
/* Ziehen von Tabs (Zeiger-Ereignisse statt HTML5-DnD → auch Wayland)  */
/* ------------------------------------------------------------------ */

type DropTarget =
  | { groupId: string; zone: DropSide | 'center' }
  /** Auf eine Tab-Leiste: vor dem Tab mit Position `index` einfügen */
  | { groupId: string; zone: 'strip'; index: number }

const useDrag = create<{ termId: string | null; target: DropTarget | null; x: number; y: number }>(() => ({
  termId: null,
  target: null,
  x: 0,
  y: 0
}))

/** Ziel unter dem Mauszeiger bestimmen: Tab-Leiste (mit Position) oder Gruppenfläche (Rand/Mitte). */
function hitTest(x: number, y: number): DropTarget | null {
  const hit = document.elementFromPoint(x, y)
  const strip = hit?.closest<HTMLElement>('[data-group-strip]')
  if (strip) {
    const tabs = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')]
    // Position in the group: tabs that do not fit may be missing in the bar
    const place = (i: number): number => Number(tabs[i]?.dataset.tabIndex ?? i)
    let index = tabs.length ? place(tabs.length - 1) + 1 : 0
    for (let i = 0; i < tabs.length; i++) {
      const r = tabs[i]!.getBoundingClientRect()
      if (x < r.left + r.width / 2) {
        index = place(i)
        break
      }
    }
    return { groupId: strip.dataset.groupStrip!, zone: 'strip', index }
  }
  const el = hit?.closest<HTMLElement>('[data-group-body]')
  if (!el) return null
  const r = el.getBoundingClientRect()
  const fx = (x - r.left) / r.width
  const fy = (y - r.top) / r.height
  // Randzonen: äußere 25 %; die nächstgelegene Kante gewinnt
  const edges: [DropSide, number][] = [
    ['left', fx],
    ['right', 1 - fx],
    ['top', fy],
    ['bottom', 1 - fy]
  ]
  const [side, dist] = edges.sort((a, b) => a[1] - b[1])[0]!
  return { groupId: el.dataset.groupBody!, zone: dist < 0.25 ? side : 'center' }
}

function startTabDrag(e: React.PointerEvent, termId: string, onClick: () => void): void {
  if (e.button !== 0) return
  const startX = e.clientX
  const startY = e.clientY
  let dragging = false
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    document.body.style.cursor = ''
  }
  const move = (ev: PointerEvent): void => {
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return
    if (!dragging) {
      dragging = true
      document.body.style.cursor = 'grabbing'
    }
    useDrag.setState({ termId, target: hitTest(ev.clientX, ev.clientY), x: ev.clientX, y: ev.clientY })
  }
  const up = (): void => {
    stop()
    const { target } = useDrag.getState()
    useDrag.setState({ termId: null, target: null })
    if (!dragging) return onClick()
    if (!target) return
    const tabs = useTabs.getState()
    if (target.zone === 'strip') tabs.moveTo(termId, target.groupId, target.index)
    else if (target.zone === 'center') tabs.moveTo(termId, target.groupId)
    else tabs.moveToSide(termId, target.groupId, target.zone)
  }
  const cancel = (): void => {
    stop()
    useDrag.setState({ termId: null, target: null })
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
}

/** Schwebende Vorschau beim Ziehen. */
export function DragGhost() {
  const { termId, x, y } = useDrag()
  const title = useTabs((s) => (termId ? termTitle(termId, s) : ''))
  if (!termId) return null
  return (
    <div
      className="pointer-events-none fixed z-[300] max-w-[220px] truncate rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg shadow-[var(--shadow-pop)]"
      style={{ left: Math.min(x + 12, window.innerWidth - 230), top: y + 10 }}
    >
      {title}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Gruppe                                                              */
/* ------------------------------------------------------------------ */

export function GroupView({ group, multi }: { group: Group; multi: boolean }) {
  const activeGroupId = useTabs((s) => s.activeGroupId)
  const target = useDrag((s) => (s.termId && s.target?.groupId === group.id ? s.target : null))
  const isActive = activeGroupId === group.id
  const dropIndex = target?.zone === 'strip' ? target.index : null
  // In full screen the tabs are shown only when the view is split, to tell the parts apart
  const strip = useFullscreen((s) => !s.on || multi)
  // The compact menu has no colored tab whose color could run out below it
  const glow = useSettings((s) => s.settings.tabStyle !== 'menu') && strip
  // The groups at the top edge show their tabs in the top bar, each above its group
  const inTopBar = useTabsInTopBar()
  const atTop = useTabs((s) => !!s.layout && edgesOf(s.layout, group.id).top)
  const atRight = useTabs((s) => !!s.layout && edgesOf(s.layout, group.id).right)
  const area = useTopBar((s) => s.area)
  const barArea = inTopBar && atTop ? area : null
  const rootRef = useRef<HTMLDivElement>(null)
  const place = usePlaceInTopBar(rootRef, barArea, atRight)
  // Art der Verbindung je Tab (RDP wird anders dargestellt als Terminals)
  const kinds = useTabs(
    useShallow((s) => Object.fromEntries(group.tabs.map((id) => [id, s.terms[id]?.files ? 'files' : (connOfTerm(id, s)?.kind ?? 'ssh')])))
  )

  return (
    <div ref={rootRef} className="flex h-full w-full flex-col bg-content" data-testid="group">
      {strip &&
        (barArea
          ? place &&
            createPortal(
              <div className="absolute bottom-0" style={{ left: place.left, width: place.width }}>
                {/* Continues the line between the parts of a split view */}
                {place.divided && <span className="absolute -top-1 bottom-0 -left-[3px] w-px bg-line-strong" />}
                <TabStrip group={group} active={isActive} dropIndex={dropIndex} topBar={place} />
              </div>,
              barArea
            )
          : <TabStrip group={group} active={isActive} dropIndex={dropIndex} topBar={null} />)}
      <div className="relative min-h-0 flex-1" data-group-body={group.id}>
        {group.tabs.map((id) => (
          <div key={id} data-pane-of={id} className={cn('absolute inset-0', id !== group.active && 'invisible pointer-events-none')}>
            {kinds[id] === 'rdp' ? (
              <RdpPane termId={id} dimmed={multi && !isActive} tabLine={strip} />
            ) : kinds[id] === 'vnc' ? (
              <VncPane termId={id} dimmed={multi && !isActive} tabLine={strip} />
            ) : kinds[id] === 'files' ? (
              <FilesPane termId={id} active={id === group.active} dimmed={multi && !isActive} glow={glow} />
            ) : (
              <TerminalPane paneId={id} active={id === group.active} dimmed={multi && !isActive} glow={glow} />
            )}
          </div>
        ))}
        {target && target.zone !== 'strip' && <DropPreview zone={target.zone} />}
      </div>
    </div>
  )
}

interface TopBarPlace {
  /** Position in the area of the top bar for tabs */
  left: number
  width: number
  /** How much further right than its group the tab bar starts, next to the button that shows the sidebar */
  shift: number
  /** Another group is to the left */
  divided: boolean
}

/** Where the tab bar of a group is in the top bar; null while the group shows it itself */
function usePlaceInTopBar(groupRef: RefObject<HTMLDivElement | null>, area: HTMLElement | null, last: boolean): TopBarPlace | null {
  const [place, setPlace] = useState<TopBarPlace | null>(null)
  useLayoutEffect(() => {
    const el = groupRef.current
    if (!area || !el) return setPlace(null)
    const measure = (): void => {
      const a = area.getBoundingClientRect()
      const g = el.getBoundingClientRect()
      if (last) useTopBar.setState({ lastGroupLeft: Math.max(a.left, g.left) })
      const left = Math.max(0, g.left - a.left)
      const next = { left, width: Math.max(0, Math.min(g.right, a.right) - a.left - left), shift: a.left + left - g.left, divided: g.left > a.left + 1 }
      setPlace((p) => (p && p.left === next.left && p.width === next.width && p.shift === next.shift && p.divided === next.divided ? p : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(area)
    return () => observer.disconnect()
  }, [groupRef, area, last])
  return area ? place : null
}

function DropPreview({ zone }: { zone: DropSide | 'center' }) {
  const pos: Record<DropSide | 'center', string> = {
    center: 'inset-2',
    left: 'top-2 bottom-2 left-2 w-[calc(50%-12px)]',
    right: 'top-2 bottom-2 right-2 w-[calc(50%-12px)]',
    top: 'top-2 left-2 right-2 h-[calc(50%-12px)]',
    bottom: 'bottom-2 left-2 right-2 h-[calc(50%-12px)]'
  }
  return (
    <div
      className={cn('pointer-events-none absolute z-20 rounded-lg border-2 border-accent bg-accent/15 transition-all duration-100', pos[zone])}
      data-testid="drop-preview"
      data-zone={zone}
    />
  )
}

/** Schmale Zeile einer Gruppe: Tabs nebeneinander oder kompaktes Menü (einstellbar). */
function TabStrip({ group, active, dropIndex, topBar }: { group: Group; active: boolean; dropIndex: number | null; topBar: TopBarPlace | null }) {
  const top = topBar !== null
  const shift = topBar?.shift ?? 0
  const style = useSettings((s) => s.settings.tabStyle)
  const overflow = useSettings((s) => s.settings.tabOverflow)
  const barRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const draggingId = useDrag((s) => s.termId)
  const pinnedCount = useTabs((s) => group.tabs.filter((id) => s.terms[id]?.pinned).length)

  const broadcasting = useBroadcast((s) => s.on)
  const [barWidth, setBarWidth] = useState(Infinity)
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const measure = (): void => setBarWidth(bar.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])
  // In the top bar, the button for a new tab follows the tabs, and the bar is only as wide as they are
  const room = topBar ? topBar.width - NEW_TAB_WIDTH - (broadcasting ? BROADCAST_TOGGLE_WIDTH : 0) : barWidth
  const fitting = fittingTabs(group.tabs.length, room)
  const overflows = style === 'tabs' && fitting < group.tabs.length
  const shown = overflows && overflow === 'menu' ? visibleTabs(group.tabs, group.active, fitting) : group.tabs

  // Closing several tabs in a row: the tabs keep their width until the mouse leaves the bar
  const [heldWidth, setHeldWidth] = useState<number | null>(null)
  const holds = useRef(false)
  const closeWithMouse = (id: string): void => {
    holds.current = true
    const tab = stripRef.current?.querySelector<HTMLElement>(`[data-term-id="${CSS.escape(id)}"]`)
    if (tab) setHeldWidth(widthAfterClose(tab.getBoundingClientRect().width, heldWidth, shown.length, id === shown.at(-1)))
    void useTabs.getState().closeTab(id)
  }
  const release = (): void => {
    holds.current = false
    setHeldWidth(null)
  }
  const [tabCount, setTabCount] = useState(group.tabs.length)
  if (tabCount !== group.tabs.length) {
    setTabCount(group.tabs.length)
    // A new tab needs space
    if (group.tabs.length > tabCount) setHeldWidth(null)
  }

  // Tabs glide to their new place when others are opened, closed or moved
  const places = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const before = places.current
    const tabs = [...(stripRef.current?.querySelectorAll<HTMLElement>('[data-term-id]') ?? [])]
    places.current = new Map(tabs.map((el) => [el.dataset.termId ?? '', el.offsetLeft]))
    const same = before.size === tabs.length && [...before.keys()].every((id, i) => id === tabs[i]?.dataset.termId)
    if (same || !motionAllowed()) return
    for (const el of tabs) {
      const moved = (before.get(el.dataset.termId ?? '') ?? el.offsetLeft) - el.offsetLeft
      if (moved) slideFrom(el, moved, 0)
    }
  })

  // Tells the content of each tab where the tab is: the color of the header starts there
  const tabIds = shown.join()
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const place = (glide: boolean): void => {
      for (const tab of strip.querySelectorAll<HTMLElement>('[role="tab"]')) {
        const id = tab.dataset.termId
        const pane = id && document.querySelector<HTMLElement>(`[data-pane-of="${CSS.escape(id)}"]`)
        if (!pane) continue
        setLength(pane, '--tab-x', shift + tab.offsetLeft - strip.offsetLeft - strip.scrollLeft + tab.offsetWidth / 2, glide)
      }
    }
    // The color glides along with the tab when it was moved
    place(true)
    const update = (): void => place(false)
    const observer = new ResizeObserver(update)
    observer.observe(strip)
    for (const tab of strip.querySelectorAll('[role="tab"]')) observer.observe(tab)
    strip.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      strip.removeEventListener('scroll', update)
    }
  }, [tabIds, pinnedCount, style, group.active, shift])

  // Aktiven Tab sichtbar halten
  const lastActive = useRef(group.active)
  useEffect(() => {
    const changed = lastActive.current !== group.active
    lastActive.current = group.active
    // Closing other tabs with the mouse must not move the tabs away from it
    if (!changed && holds.current) return
    const strip = stripRef.current
    // The last tab: to the very end, so that nothing is left to scroll
    if (strip && group.active === group.tabs.at(-1)) strip.scrollLeft = strip.scrollWidth
    else strip?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [group.active, group.tabs, overflows])

  return (
    // In the top bar, the free area behind the tabs moves the window, but a tab can still be dropped there
    <div className="flex h-10 shrink-0 items-center bg-strip" data-group-strip={top ? group.id : undefined}>
      <div ref={barRef} className={cn('flex h-full min-w-0 items-center', top ? 'no-drag flex-initial' : 'flex-1')} onPointerLeave={release}>
        <div
          ref={stripRef}
          role="tablist"
          data-group-strip={group.id}
          data-testid="tab-strip"
          className={cn('flex h-full min-w-0 items-center overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', !top && 'flex-1')}
          style={top && style === 'tabs' ? { width: stripWidth(shown.length, heldWidth, pinnedCount) } : undefined}
          onWheel={(e) => {
            if (stripRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) stripRef.current.scrollLeft += e.deltaY
          }}
        >
          {style === 'menu' ? (
            <TabMenu group={group} active={active} highlight={dropIndex !== null} />
          ) : (
            shown.map((id, at) => {
              const i = group.tabs.indexOf(id)
              return (
                <Fragment key={id}>
                  {at > 0 && i >= pinnedCount && group.tabs.indexOf(shown[at - 1]!) < pinnedCount && <span className="mx-1.5 h-4 w-px shrink-0 bg-line-strong" data-testid="pinned-separator" />}
                  <TabButton
                    termId={id}
                    index={i}
                    selected={id === group.active}
                    groupActive={active}
                    dragging={draggingId === id}
                    marker={dropIndex === i ? 'left' : dropIndex === i + 1 && at === shown.length - 1 ? 'right' : null}
                    width={heldWidth}
                    minWidth={top ? topBarMinWidth(room, overflows) : TAB_MIN_WIDTH}
                    onClose={() => closeWithMouse(id)}
                  />
                </Fragment>
              )
            })
          )}
          {/* freie Fläche hinter den Tabs ist ebenfalls Ablageziel (ans Ende) */}
          {!top && <div className="h-full min-w-6 flex-1" />}
        </div>
        {overflows && (overflow === 'menu' ? <HiddenTabs group={group} shown={shown} /> : <ScrollButtons stripRef={stripRef} tabIds={tabIds} />)}
      </div>
      <BroadcastToggle termId={group.active} />
      <NewTabButton group={group} />
    </div>
  )
}

const NEW_TAB_WIDTH = 38
const BROADCAST_TOGGLE_WIDTH = 30

/** Width of the tabs with their padding and the line behind the pinned tabs, while there is enough space */
function stripWidth(count: number, tabWidth: number | null, pinned: number): number {
  return count * (tabWidth ?? TAB_MAX_WIDTH) + 16 + (pinned > 0 && pinned < count ? 13 : 0)
}

async function renameTab(termId: string): Promise<void> {
  const name = await textDialog({
    title: t('Rename tab'),
    message: t('Leave empty to use the original name.'),
    label: t('Name'),
    initial: termTitle(termId),
    confirmLabel: t('Rename'),
    validate: (v) => (v.trim().length > TAB_NAME_MAX ? t('Enter at most {count} characters.', { count: TAB_NAME_MAX }) : null)
  })
  // Unchanged: keep following the name of the session
  if (name !== null && name !== termTitle(termId)) useTabs.getState().rename(termId, name)
}

/** Context menu of a tab (also of the compact tab menu, for its active tab). */
function TabContextMenu({ termId, children }: { termId: string; children: ReactNode }) {
  const s = useTabs()
  const pinned = !!s.terms[termId]?.pinned
  const tabs = groupOf(termId, s.groups)?.tabs ?? []
  const conn = connOfTerm(termId, s)
  const shell = !s.terms[termId]?.action && !s.terms[termId]?.editor
  const duplicable = !!conn && canDuplicate(conn)
  const canReconnect = shell && !!conn && conn.kind !== 'local' && conn.kind !== 'remoting'
  const nothing = (scope: 'others' | 'left' | 'right'): boolean => tabsToClose(tabs, termId, scope, (id) => !!s.terms[id]?.pinned).length === 0
  const closeKey = closeTabShortcut()
  // Entries without an icon keep their text aligned with the others
  const noIcon = <span className="w-3.5 shrink-0" />

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass} data-testid="tab-context-menu" onCloseAutoFocus={restoreFocusAfterDialog}>
          {duplicable && (
            <>
              <ContextMenu.Item className={menuItemClass} onSelect={() => s.duplicate(termId)} data-testid="tab-duplicate">
                <Copy size={14} /> {t('Duplicate')}
              </ContextMenu.Item>
              <ContextMenu.Item
                className={menuItemClass}
                onSelect={() => {
                  s.activate(termId)
                  s.split('horizontal')
                }}
                data-testid="tab-split"
              >
                <Columns2 size={14} /> {t('Split right')} <Kbd>{shortcutLabel('D')}</Kbd>
              </ContextMenu.Item>
            </>
          )}
          <ContextMenu.Item className={menuItemClass} onSelect={() => void renameTab(termId)} data-testid="tab-rename">
            <TextCursorInput size={14} /> {t('Rename tab …')}
          </ContextMenu.Item>
          {canReconnect && (
            <ContextMenu.Item className={menuItemClass} disabled={conn?.status === 'connecting'} onSelect={() => void s.reconnect(termId)} data-testid="tab-reconnect">
              <RotateCw size={14} /> {conn?.status === 'idle' ? t('Connect') : t('Reconnect')}
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => s.setPinned(termId, !pinned)} data-testid="tab-pin">
            {pinned ? <PinOff size={14} /> : <Pin size={14} />} {pinned ? t('Unpin') : t('Pin')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => void s.closeTab(termId)} data-testid="tab-close">
            <X size={14} /> {t('Close')} {closeKey && <Kbd>{closeKey}</Kbd>}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} disabled={nothing('others')} onSelect={() => void s.closeTabs(termId, 'others')} data-testid="tab-close-others">
            {noIcon} {t('Close others')}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} disabled={nothing('left')} onSelect={() => void s.closeTabs(termId, 'left')} data-testid="tab-close-left">
            {noIcon} {t('Close tabs to the left')}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} disabled={nothing('right')} onSelect={() => void s.closeTabs(termId, 'right')} data-testid="tab-close-right">
            {noIcon} {t('Close tabs to the right')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} disabled={s.closed.length === 0} onSelect={() => s.reopenClosed()} data-testid="tab-reopen">
            <Undo2 size={14} /> {t('Reopen closed tab')} <Kbd>{reopenTabShortcut()}</Kbd>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function TabButton({
  termId,
  index,
  selected,
  groupActive,
  dragging,
  marker,
  width,
  minWidth,
  onClose
}: {
  termId: string
  index: number
  selected: boolean
  groupActive: boolean
  dragging: boolean
  marker: 'left' | 'right' | null
  /** Fixed width while several tabs are closed with the mouse; null: all tabs share the available space */
  width: number | null
  minWidth: number
  onClose: () => void
}) {
  const s = useTabs()
  const conn = connOfTerm(termId, s)
  const sessionColor = useConnColor(conn)
  const title = termTitle(termId, s)
  const { name, number } = termTitleParts(termId, s)
  const terminalTheme = useSettings((x) => x.settings.terminalTheme)
  const dark = useSettings((x) => x.dark)
  // The active tab has the colors of the terminal below, which may differ from those of the app
  const theme = (conn && isDesktop(conn)) || (s.terms[termId]?.files && conn?.status === 'ready') ? null : resolveTerminalTheme(terminalTheme, dark)
  const flow = useTabHeaders((x) => x.flow[termId] ?? 0)
  const activeColor = theme ? tabColor(sessionColor, 'active', theme.background, isDarkTheme(theme)) : rdpTabColor(sessionColor, dark)
  const colors = {
    '--tab-rest': tabColor(sessionColor, 'rest', 'var(--bg-tab)', dark),
    '--tab-color': activeColor,
    // The active tab of a terminal gets weaker below the title and runs out in the terminal (see TabGlow). It keeps its
    // color for a remote desktop and as far as the header below continues it.
    '--tab-end': theme ? tabEdgeColor(activeColor, theme.background, flow) : activeColor,
    color: selected ? theme?.foreground : undefined
  }
  const pinned = !!s.terms[termId]?.pinned
  // Its content is not dimmed either (see TerminalPane)
  const receives = useReceivesInput(termId)

  return (
    <TabContextMenu termId={termId}>
      <div
        role="tab"
        aria-selected={selected}
        tabIndex={-1}
        title={termTooltip(termId, s)}
        data-testid={`tab-${index}`}
        data-term-id={termId}
        data-tab-index={index}
        style={width === null ? { flex: `0 1 ${TAB_MAX_WIDTH}px`, minWidth } : { flex: `0 0 ${width}px` }}
        data-title={title}
        data-pinned={pinned || undefined}
        data-activity={s.terms[termId]?.activity || undefined}
        onPointerDown={(e) => startTabDrag(e, termId, () => useTabs.getState().activate(termId))}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault()
            // A pinned tab is not closed by accident; the menu and the shortcut still close it
            if (!pinned) onClose()
          }
        }}
        // The whole height of the bar can be clicked, also above and below the visible tab. The scroll margin leaves
        // space for the corners of the active tab, which are curved outwards.
        className={cn('group relative flex h-full scroll-mx-2.5 animate-fade cursor-default items-center px-0.5 text-[13px] select-none', selected && 'z-10', dragging && 'opacity-50')}
      >
        {marker && <span className={cn('absolute top-1.5 bottom-1.5 z-20 w-0.5 rounded bg-accent', marker === 'left' ? '-left-px' : '-right-px')} />}
        <div
          style={colors as CSSProperties}
          className={cn(
            'tab-face flex h-[30px] w-full items-center gap-2 rounded-lg pr-1 pl-2.5 font-medium',
            !selected && 'text-fg'
          )}
        >
          <span className="tab-shape" data-active={selected || undefined} data-dimmed={(selected && !groupActive && !receives) || undefined} aria-hidden />
          <TermIndicator termId={termId} />
          {/* Only the name is cut off, not the number that tells same-named tabs apart */}
          <span className="relative flex min-w-0 flex-1">
            <span className="min-w-0 truncate" data-testid="tab-name">
              {name}
            </span>
            {number && (
              <span className="shrink-0 whitespace-pre" data-testid="tab-number">
                {number}
              </span>
            )}
          </span>
          <button
            type="button"
            aria-label={pinned ? t('Unpin tab') : t('Close tab')}
            title={pinned ? t('Unpin tab') : undefined}
            data-testid={pinned ? `tab-unpin-${index}` : `tab-close-${index}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              if (pinned) useTabs.getState().setPinned(termId, false)
              else onClose()
            }}
            className={cn(
              'relative flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md transition-[opacity,background-color] duration-150 hover:bg-current/15',
              selected || pinned ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-70 hover:opacity-100!'
            )}
          >
            {pinned ? <Pin size={13} /> : <X size={14} />}
          </button>
        </div>
      </div>
    </TabContextMenu>
  )
}

function ActivityDot() {
  return <span className="h-2 w-2 shrink-0 rounded-full bg-accent" role="img" aria-label={t('New output')} title={t('New output')} data-testid="tab-activity" />
}

/**
 * The one symbol of a tab: what is worth knowing (state of an action, disconnected, connecting, new output),
 * otherwise the type of the session.
 */
function TermIndicator({ termId }: { termId: string }) {
  const term = useTabs((s) => s.terms[termId])
  const conn = useTabs((s) => connOfTerm(termId, s))
  const status = conn?.status
  const state = term?.action?.state
  const waitsForLogin = useWaitsForLogin(termId)
  let icon: ReactNode
  if (state === 'ok') icon = <Check size={14} strokeWidth={3} className="text-success" data-testid="action-state-ok" aria-label={t('Succeeded')} />
  else if (state === 'failed') icon = <X size={14} strokeWidth={3} className="text-danger" data-testid="action-state-failed" aria-label={t('Failed')} />
  else if (waitsForLogin) icon = <KeyRound size={14} className="text-accent" data-testid="tab-login" aria-label={t('Waiting for login')} />
  else if (state) icon = <Loader2 size={14} className="animate-spin text-accent" data-testid="action-state-running" aria-label={t('Running')} />
  else if (status === 'connecting') icon = <Loader2 size={14} className="animate-spin opacity-70" data-testid="tab-connecting" aria-label={t('Connecting')} />
  else if (status === 'error' || status === 'closed' || status === 'idle')
    // Not connected yet (tab from the last start) is no problem and therefore not red
    icon = <Unplug size={14} className={status === 'idle' ? 'opacity-70' : 'text-danger'} data-testid="tab-disconnected" aria-label={t('Disconnected')} />
  else if (term?.activity) icon = <ActivityDot />
  else if (term?.editor) icon = <FilePen size={14} className="text-accent" data-testid="editor-tab-icon" aria-label={t('Terminal editor')} />
  else if (term?.files) icon = <Files size={15} className="opacity-85" data-testid="tab-type-files" aria-label={t('Files')} />
  else if (conn?.kind === 'rdp') icon = <Monitor size={16} className="opacity-85" data-testid="tab-type-rdp" aria-label="RDP" />
  else if (conn?.kind === 'local') icon = <Laptop size={16} className="opacity-85" data-testid="tab-type-local" aria-label={t('Local terminal')} />
  else if (conn && conn.kind !== 'ssh' && conn.kind !== 'remoting') {
    const Icon = PROTOCOL_ICONS[conn.kind]
    icon = <Icon size={16} className="opacity-85" data-testid={`tab-type-${conn.kind}`} aria-label={t(PROTOCOL_NAMES[conn.kind])} />
  } else icon = <Terminal size={16} strokeWidth={2.4} className="opacity-85" data-testid="tab-type-ssh" aria-label="SSH" />
  return <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">{icon}</span>
}

/** While input goes to several terminals: leaves out the terminal of this group or includes it again */
function BroadcastToggle({ termId }: { termId: string }) {
  const on = useBroadcast((s) => s.on)
  const excluded = useBroadcast((s) => s.excluded.has(termId))
  const shell = useTabs((s) => on && visibleShells(s).includes(termId))
  if (!on || !shell) return null
  const label = excluded ? t('Send input to this terminal') : t('Do not send input to this terminal')
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={!excluded}
      title={label}
      data-testid="broadcast-include"
      onClick={() => useBroadcast.getState().setExcluded(termId, !excluded)}
      className={cn('no-drag ml-1 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md hover:bg-hover', excluded ? 'text-fg-3 opacity-60' : 'bg-warning/25 text-warning')}
    >
      <RadioTower size={15} />
    </button>
  )
}

/** „+“ am Ende der Leiste: neuer Tab in dieser Gruppe. */
function NewTabButton({ group }: { group: Group }) {
  const conn = useTabs((s) => connOfTerm(group.active, s))
  const focusGroup = (): void => {
    if (useTabs.getState().activeGroupId !== group.id) useTabs.getState().activate(group.active)
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={t('New tab')}
          title={t('New tab')}
          data-testid="new-tab"
          className="no-drag mx-1.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-active"
        >
          <Plus size={16} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass}>
          {conn?.kind === 'ssh' && (
            <DropdownMenu.Item className={menuItemClass} onSelect={() => useTabs.getState().duplicate(group.active)} data-testid="new-tab-same">
              <Copy size={14} /> {conn.label} ({t('same connection')})
            </DropdownMenu.Item>
          )}
          {provides('localTerminal') && (
            <>
              <DropdownMenu.Item className={menuItemClass} onSelect={() => useTabs.getState().openLocal(group.id)} data-testid="new-tab-local">
                <SquareTerminal size={14} /> {t('Local terminal')}
              </DropdownMenu.Item>
              <LocalShellSubmenu onSelect={(shell) => useTabs.getState().openLocal(group.id, shell)} />
            </>
          )}
          <DropdownMenu.Item
            className={menuItemClass}
            onSelect={() => {
              focusGroup()
              useDialogs.getState().setPaletteOpen(true)
            }}
          >
            <Server size={14} /> {t('Other session …')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

const overflowButtonClass = 'flex h-[26px] shrink-0 items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg'

/** The tabs do not fit: buttons that scroll the bar, in addition to the mouse wheel */
function ScrollButtons({ stripRef, tabIds }: { stripRef: RefObject<HTMLDivElement | null>; tabIds: string }) {
  const [ends, setEnds] = useState({ left: false, right: false })
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const update = (): void => {
      const left = strip.scrollLeft > 1
      const right = strip.scrollLeft < strip.scrollWidth - strip.clientWidth - 1
      setEnds((e) => (e.left === left && e.right === right ? e : { left, right }))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(strip)
    strip.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      strip.removeEventListener('scroll', update)
    }
  }, [stripRef, tabIds])
  const scroll = (direction: 1 | -1): void => {
    const strip = stripRef.current
    const by = Math.max(TAB_MIN_WIDTH, (strip?.clientWidth ?? 0) * 0.7)
    strip?.scrollBy({ left: direction * by, behavior: motionAllowed() ? 'smooth' : 'auto' })
  }
  return (
    <div className="ml-1 flex shrink-0" data-testid="tab-scroll">
      {(['left', 'right'] as const).map((side) => {
        const label = side === 'left' ? t('Scroll tabs left') : t('Scroll tabs right')
        return (
          <button
            key={side}
            type="button"
            aria-label={label}
            title={label}
            disabled={!ends[side]}
            data-testid={`tab-scroll-${side}`}
            onClick={() => scroll(side === 'left' ? -1 : 1)}
            className={cn(overflowButtonClass, 'w-6 disabled:pointer-events-none disabled:opacity-35')}
          >
            {side === 'left' ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </button>
        )
      })}
    </div>
  )
}

/** The tabs do not fit: button with the number of the remaining tabs, opens their list */
function HiddenTabs({ group, shown }: { group: Group; shown: string[] }) {
  const s = useTabs()
  const [open, setOpen] = useState(false)
  const hidden = group.tabs.filter((id) => !shown.includes(id))
  const label = t('More tabs: {count}', { count: hidden.length })
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <button type="button" aria-label={label} title={label} data-testid="tab-overflow" className={cn(overflowButtonClass, 'ml-1 gap-1 px-1.5 text-xs tabular-nums data-[state=open]:bg-active')}>
          {hidden.some((id) => s.terms[id]?.activity) && <ActivityDot />}
          {hidden.length}
          <ChevronDown size={14} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={cn(menuContentClass, 'max-h-[60vh] min-w-[240px] overflow-y-auto')}>
          <TabMenuItems group={group} ids={hidden} close={() => setOpen(false)} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** Entries of a list of tabs, each with a close button */
function TabMenuItems({ group, ids, close }: { group: Group; ids: string[]; close: () => void }) {
  const s = useTabs()
  return ids.map((id) => {
    const i = group.tabs.indexOf(id)
    return (
      <DropdownMenu.Item key={id} className={cn(menuItemClass, 'group pr-1')} onSelect={() => useTabs.getState().activate(id)} data-testid={`menu-tab-${i}`}>
        <TermIndicator termId={id} />
        <span className={cn('min-w-0 flex-1 truncate', id === group.active && 'font-semibold')}>{termTitle(id, s)}</span>
        {s.terms[id]?.pinned && <Pin size={11} className="shrink-0" aria-label={t('Pinned')} />}
        {i < 9 && <Kbd>{i + 1}</Kbd>}
        <button
          type="button"
          aria-label={t('Close tab')}
          className="ml-1 flex h-5 w-5 items-center justify-center rounded opacity-60 hover:bg-black/15 hover:opacity-100"
          // Das Menü wählt Einträge schon beim Loslassen aus und schließt sich –
          // daher hier beim Loslassen reagieren und das Ereignis vom Eintrag fernhalten.
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => {
            e.preventDefault()
            e.stopPropagation()
            close()
            void useTabs.getState().closeTab(id)
          }}
          onClick={(e) => e.stopPropagation()}
          data-testid={`menu-tab-close-${i}`}
        >
          <X size={12} />
        </button>
      </DropdownMenu.Item>
    )
  })
}

/** Kompakte Variante: aktiver Tab als Knopf, Klick öffnet die Liste, Ziehen verschiebt den Tab. */
function TabMenu({ group, active, highlight }: { group: Group; active: boolean; highlight: boolean }) {
  const s = useTabs()
  const current = group.active
  const news = group.tabs.some((id) => s.terms[id]?.activity)
  const index = group.tabs.indexOf(current)
  const [open, setOpen] = useState(false)
  const focusGroup = (): void => {
    if (useTabs.getState().activeGroupId !== group.id) useTabs.getState().activate(current)
  }

  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <TabContextMenu termId={current}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            role="tab"
            aria-selected
            data-testid="tab-menu"
            data-term-id={current}
            onPointerDown={(e) => {
              // Klick öffnet das Menü, Ziehen verschiebt den Tab → sofortiges Öffnen durch Radix unterbinden
              if (e.button !== 0) return
              e.preventDefault()
              startTabDrag(e, current, () => {
                focusGroup()
                setOpen((o) => !o)
              })
            }}
            className={cn(
              'flex h-[30px] max-w-[320px] min-w-0 items-center gap-2 rounded-lg bg-tab px-2.5 text-[13px] transition-colors hover:bg-hover aria-expanded:bg-active',
              active ? 'font-medium text-fg' : 'text-fg-2',
              highlight && 'ring-2 ring-accent'
            )}
          >
            <TermIndicator termId={current} />
            {s.terms[current]?.pinned && <Pin size={11} className="shrink-0 text-fg-3" aria-label={t('Pinned')} />}
            <span className="truncate">{termTitle(current, s)}</span>
            {group.tabs.length > 1 && (
              <span className="shrink-0 rounded bg-active px-1 text-[10px] text-fg-2 tabular-nums">
                {index + 1}/{group.tabs.length}
              </span>
            )}
            {news && <ActivityDot />}
            <ChevronDown size={12} className="shrink-0 text-fg-3" />
          </button>
        </DropdownMenu.Trigger>
      </TabContextMenu>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={cn(menuContentClass, 'max-h-[60vh] min-w-[240px] overflow-y-auto')}>
          <TabMenuItems group={group} ids={group.tabs} close={() => setOpen(false)} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
