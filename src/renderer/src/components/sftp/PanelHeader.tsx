import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Ellipsis, Pencil, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { fitToolbar } from '@shared/toolbarFit'
import { cn } from '@/lib/util'
import { IconButton, menuContentClass, menuItemClass, Tip } from '../ui'

export type ToolAction = { id: string; label: string; icon: ReactNode; onSelect: () => void; disabled?: boolean; active?: boolean }

/** Width of one toolbar button (28 px) plus the gap between buttons. */
const TOOL_SLOT = 30
const PANE_TITLE_MIN = 110

/**
 * Header with title and toolbar. Buttons that do not fit into the width of the panel
 * move into a "More actions" menu, so that every action stays reachable.
 */
export function PanelHeader({
  title,
  icon,
  onClose,
  badge,
  actions = [],
  testId = 'sftp'
}: {
  title: string
  /** Heading of a pane in a file tab: symbol and name instead of the small capitals of a panel */
  icon?: ReactNode
  onClose?: () => void
  /** Always visible, before the buttons */
  badge?: ReactNode
  actions?: ToolAction[]
  testId?: string
}) {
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
      // A long session name is shortened instead of moving all buttons into the menu
      const used = (titleRef.current?.offsetWidth ?? PANE_TITLE_MIN) + (badgeRef.current?.offsetWidth ?? 0) + TOOL_SLOT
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
    <div ref={ref} className="flex h-10 shrink-0 items-center gap-0.5 overflow-hidden px-2" data-testid={`${testId}-toolbar`}>
      {icon ? (
        <span className="mr-auto flex min-w-0 items-center gap-2 pr-1 pl-1 text-[13px] font-semibold" title={title}>
          <span className="shrink-0 text-fg-2">{icon}</span>
          <span className="truncate">{title}</span>
        </span>
      ) : (
        <span ref={titleRef} className="mr-auto shrink-0 pr-1 pl-1 text-xs font-semibold tracking-wide text-fg-2 uppercase">
          {title}
        </span>
      )}
      {hasBadge && (
        <span ref={badgeRef} className="inline-flex shrink-0">
          {badge}
        </span>
      )}
      {shown.map((a) => (
        <IconButton key={a.id} label={a.label} active={a.active} disabled={a.disabled} onClick={a.onSelect} data-testid={`${testId}-tool-${a.id}`}>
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
                data-testid={`${testId}-tool-more`}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-active"
              >
                <Ellipsis size={15} />
              </button>
            </DropdownMenu.Trigger>
          </Tip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass} onCloseAutoFocus={(e) => e.preventDefault()}>
              {more.map((a) => (
                <DropdownMenu.Item key={a.id} className={menuItemClass} disabled={a.disabled} onSelect={a.onSelect} data-testid={`${testId}-menu-${a.id}`}>
                  {a.icon} {a.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      {onClose && (
        <IconButton label={t('Close')} onClick={onClose}>
          <X size={15} />
        </IconButton>
      )}
    </div>
  )
}

/** Folder path; a click opens a parent folder. The pencil, a click next to the path or a double-click edits it. */
export function Breadcrumbs({ crumbs, onNavigate, onEdit }: { crumbs: readonly { name: string; path: string }[]; onNavigate: (p: string) => void; onEdit: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const path = crumbs.at(-1)?.path
  useEffect(() => {
    if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth
  }, [path])
  return (
    <div className="group/path flex h-7 items-center rounded-md bg-active pr-0.5">
      <div
        ref={ref}
        className="flex min-w-0 flex-1 items-center self-stretch overflow-x-auto pl-1.5 font-mono text-xs whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onDoubleClick={onEdit}
        title={t('Double-click to edit')}
      >
        {crumbs.map((c, i) => (
          <span key={c.path} className="flex items-center">
            <button type="button" className={cn('rounded px-0.5 hover:text-fg', i === crumbs.length - 1 ? 'text-fg' : 'text-fg-2')} onClick={() => onNavigate(c.path)}>
              {c.name}
            </button>
            {/* The root folder is a separator itself: "/" or "C:\\" */}
            {i > 0 && i < crumbs.length - 1 && <span className="text-fg-3">/</span>}
          </span>
        ))}
        <span className="min-w-4 flex-1 cursor-text self-stretch" onClick={onEdit} />
      </div>
      <button
        type="button"
        aria-label={t('Edit path')}
        title={t('Edit path')}
        onClick={onEdit}
        data-testid="edit-path"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-3 transition-colors group-hover/path:text-fg-2 hover:bg-hover hover:text-fg!"
      >
        <Pencil size={12} />
      </button>
    </div>
  )
}

/** Field for typing a folder path, shown in place of the breadcrumbs */
export function PathInput({ path, onDone }: { path: string; onDone: (path: string | null) => void }) {
  return (
    <input
      autoFocus
      defaultValue={path}
      spellCheck={false}
      aria-label={t('Folder path')}
      className="h-7 w-full rounded-md border border-accent bg-input px-2 font-mono text-xs shadow-[var(--focus-ring)]"
      onBlur={() => onDone(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onDone(null)
        if (e.key === 'Enter') onDone(e.currentTarget.value.trim() || null)
      }}
    />
  )
}
