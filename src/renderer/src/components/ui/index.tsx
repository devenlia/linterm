import * as Dialog from '@radix-ui/react-dialog'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Monitor, SquareTerminal, X } from 'lucide-react'
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes
} from 'react'
import { restoreFocusAfterDialog } from '@/lib/focus'
import { cn } from '@/lib/util'
import { t } from '@shared/i18n'

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }
>(function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...props }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors select-none',
        'disabled:pointer-events-none disabled:opacity-45',
        size === 'md' ? 'h-7 px-3 text-[13px]' : 'h-6 px-2.5 text-xs',
        variant === 'primary' && 'bg-accent text-accent-fg shadow-sm hover:bg-accent-hover active:brightness-95',
        variant === 'secondary' &&
          'bg-elevated text-fg shadow-[0_0.5px_1.5px_rgba(0,0,0,0.12),0_0_0_0.5px_var(--border-strong)] hover:bg-hover active:bg-active',
        variant === 'danger' && 'bg-danger text-white shadow-sm hover:brightness-110 active:brightness-95',
        variant === 'ghost' && 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
        className
      )}
      {...props}
    />
  )
})

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; shortcut?: string }
>(function IconButton({ label, active, shortcut, className, type = 'button', children, ...props }, ref) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <button
        ref={ref}
        type={type}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'no-drag inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-2 transition-colors',
          'hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-40',
          active && 'bg-active text-fg',
          className
        )}
        {...props}
      >
        {children}
      </button>
    </Tip>
  )
})

/* ------------------------------------------------------------------ */
/* Tooltip                                                             */
/* ------------------------------------------------------------------ */

export function Tip({ label, shortcut, children, side = 'bottom' }: { label: string; shortcut?: string; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tooltip.Root delayDuration={500}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={6}
          className="animate-fade z-[100] rounded-md bg-elevated px-2 py-1 text-xs text-fg shadow-[var(--shadow-pop)]"
        >
          {label}
          {shortcut && <span className="ml-2 text-fg-3">{shortcut}</span>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/* ------------------------------------------------------------------ */
/* Formularfelder                                                      */
/* ------------------------------------------------------------------ */

export const inputClass =
  'h-7 w-full rounded-md border border-line-strong bg-input px-2 text-[13px] text-fg placeholder:text-fg-3 ' +
  'transition-shadow focus:border-accent focus:shadow-[var(--focus-ring)] disabled:opacity-50'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...props }, ref) {
    return (
      <input
        ref={ref}
        spellCheck={false}
        autoComplete="off"
        className={cn(inputClass, invalid && 'border-danger focus:border-danger', className)}
        {...props}
      />
    )
  }
)

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(inputClass, 'appearance-auto pr-1', className)} {...props}>
      {children}
    </select>
  )
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
  group = false
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
  className?: string
  /** Für Knopfgruppen (Umschalter, Farbwahl): Gruppe statt <label>, sonst bekäme der erste Knopf den ganzen Text als Namen */
  group?: boolean
}) {
  const content = (
    <>
      <span className="text-xs font-medium text-fg-2">{label}</span>
      {children}
      {error ? <span className="text-xs text-danger">{error}</span> : hint ? <span className="text-xs text-fg-3">{hint}</span> : null}
    </>
  )
  return group ? (
    <div role="group" aria-label={label} className={cn('flex flex-col gap-1', className)}>
      {content}
    </div>
  ) : (
    <label className={cn('flex flex-col gap-1', className)}>{content}</label>
  )
}

export function Switch({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <label className="flex cursor-default items-start justify-between gap-4 py-1.5">
      <span className="flex flex-col">
        <span className="text-[13px] text-fg">{label}</span>
        {description && <span className="text-xs text-fg-3">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-1 h-4 w-[30px] shrink-0 rounded-full transition-colors duration-200',
          checked ? 'bg-accent' : 'bg-switch-off'
        )}
      >
        <span
          className={cn(
            'absolute top-[2px] left-[2px] h-3 w-3 rounded-full transition-transform duration-200',
            checked ? 'translate-x-3.5 bg-accent-fg' : 'bg-content'
          )}
        />
      </button>
    </label>
  )
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="inline-flex items-center gap-2 text-[13px]">
      <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className
}: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div role="radiogroup" className={cn('inline-flex gap-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex h-[26px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors',
            o.value === value ? 'bg-segment text-accent ring-1 ring-accent/45 ring-inset' : 'text-fg-2 hover:bg-hover hover:text-fg'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Modales Fenster ("Sheet")                                           */
/* ------------------------------------------------------------------ */

export function Modal({
  open,
  onClose,
  title,
  description,
  width = 440,
  children,
  footer,
  icon,
  dismissable = true,
  noInitialFocus = false,
  height,
  flush = false,
  fill = false,
  large = false,
  onEscape
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  width?: number
  children?: ReactNode
  footer?: ReactNode
  icon?: ReactNode
  dismissable?: boolean
  /** Beim Öffnen kein Element vorauswählen (Fokus liegt auf dem Dialog selbst) */
  noInitialFocus?: boolean
  /** Fixed height, e.g. so the dialog keeps its size when its content changes */
  height?: number
  /** Children fill the space between title and footer without padding or scrolling; they handle both themselves */
  flush?: boolean
  /** Fills the whole app window; the title is only for screen readers, the footer stays. Use with `flush`. */
  fill?: boolean
  /** Large window: `width` and `height` are upper limits, on smaller app windows it keeps a 24 px margin */
  large?: boolean
  /** Runs first when Escape is pressed; returns true if it handled the key, so the dialog stays open */
  onEscape?: (e: KeyboardEvent) => boolean
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="animate-fade fixed inset-0 z-50 bg-[var(--backdrop)]" />
        <Dialog.Content
          onEscapeKeyDown={(e) => {
            // A field marked with data-clear-on-escape clears its text first instead of closing the dialog
            const target = e.target
            const clears = target instanceof HTMLInputElement && target.dataset.clearOnEscape !== undefined && target.value !== ''
            if (!dismissable || clears || onEscape?.(e)) e.preventDefault()
          }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={restoreFocusAfterDialog}
          onOpenAutoFocus={(e) => {
            if (!noInitialFocus) return
            e.preventDefault()
            ;(e.currentTarget as HTMLElement | null)?.focus()
          }}
          aria-describedby={undefined}
          className={cn(
            'fixed z-50 flex flex-col bg-elevated text-fg',
            fill
              ? 'inset-0'
              : cn('animate-sheet top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl shadow-[var(--shadow-sheet)]', large ? 'max-h-[calc(100vh-48px)]' : 'max-h-[85vh]')
          )}
          style={
            fill
              ? undefined
              : large
                ? { width: `min(${width}px, calc(100vw - 48px))`, height: height ? `min(${height}px, calc(100vh - 48px))` : undefined }
                : { width: `min(${width}px, calc(100vw - 32px))`, height: height ? `min(${height}px, 85vh)` : undefined }
          }
          data-fill={fill ? 'true' : undefined}
        >
          <div className={cn('flex items-start gap-3 px-5 pt-5 pb-2', fill && 'sr-only')}>
            {icon && <div className="mt-0.5 shrink-0">{icon}</div>}
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[15px] font-semibold">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-1 text-[13px] text-fg-2">{description}</Dialog.Description>}
            </div>
            {dismissable && !fill && (
              <Dialog.Close
                aria-label={t('Close')}
                className="-mt-1 -mr-2 inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-3 hover:bg-hover hover:text-fg"
              >
                <X size={15} />
              </Dialog.Close>
            )}
          </div>
          {/* pt-1: Platz für den Fokusrahmen des ersten Feldes (sonst oben abgeschnitten) */}
          {children && flush && <div className="flex min-h-0 flex-1">{children}</div>}
          {children && !flush && <div className="min-h-0 overflow-y-auto px-5 pt-1 pb-4">{children}</div>}
          {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/* ------------------------------------------------------------------ */
/* Menü-Styles (Radix Context-/Dropdown-Menü)                          */
/* ------------------------------------------------------------------ */

export const menuContentClass =
  'animate-pop z-[90] min-w-[200px] rounded-lg bg-elevated/95 p-1 text-[13px] text-fg shadow-[var(--shadow-pop)] backdrop-blur-xl'
export const menuItemClass =
  'flex h-[26px] cursor-default items-center gap-2 rounded-[5px] px-2 outline-none select-none ' +
  'data-[highlighted]:bg-accent data-[highlighted]:text-accent-fg data-[disabled]:opacity-40 ' +
  '[&_svg]:text-fg-2 data-[highlighted]:[&_svg]:text-accent-fg'
export const menuDangerClass = 'text-danger data-[highlighted]:bg-danger data-[highlighted]:text-white'
export const menuSeparatorClass = 'mx-2 my-1 h-px bg-line'

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="ml-auto pl-4 text-xs text-fg-3 group-data-[highlighted]:text-accent-fg/80">{children}</span>
}

/** Type of a session (terminal or remote desktop), in the session tree and on tabs */
export function SessionBadge({ kind, color }: { kind: 'ssh' | 'rdp' | 'local'; color?: string | null }) {
  const local = kind === 'local'
  return (
    <span
      className={cn('flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] text-[8px] font-bold', local ? 'text-elevated' : 'text-white')}
      style={{ background: color ?? (local ? 'var(--text-2)' : 'var(--text-3)') }}
      title={local ? t('Local terminal') : kind === 'rdp' ? 'RDP' : 'SSH'}
      data-testid="session-badge"
      data-kind={kind}
    >
      {local ? <SquareTerminal size={11} strokeWidth={2.5} /> : kind === 'rdp' ? <Monitor size={10} strokeWidth={2.5} /> : '›_'}
    </span>
  )
}

export function StatusDot({ status, className }: { status?: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-block h-[7px] w-[7px] shrink-0 rounded-full',
        status === 'ready' && 'bg-success',
        status === 'connecting' && 'animate-pulse-dot bg-warning',
        (status === 'error' || status === 'closed') && 'bg-danger',
        (!status || status === 'idle') && 'bg-fg-3/50',
        className
      )}
    />
  )
}
