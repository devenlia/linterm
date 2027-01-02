import { useEffect, useRef, type KeyboardEvent } from 'react'
import { PROTOCOLS, type Protocol } from '@shared/types'
import { t, tk } from '@shared/i18n'
import { cn } from '@/lib/util'
import { PROTOCOL_ICONS, PROTOCOL_NAMES } from '../ui/SessionIcon'

/** Full names, shown when the pointer rests on a tab */
const PROTOCOL_LABELS: Record<Protocol, string> = {
  ssh: tk('SSH (terminal)'),
  sftp: tk('SFTP (files)'),
  rdp: tk('RDP (Remote Desktop)'),
  vnc: tk('VNC (screen)'),
  telnet: tk('Telnet or raw TCP'),
  serial: tk('Serial port'),
  command: tk('Command on this computer')
}

const KEY_STEPS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }

/** Connection type of a session: all types side by side, with the symbols of the session tree and the tabs */
export function ProtocolTabs({ value, onChange }: { value: Protocol; onChange: (v: Protocol) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const byKeyboard = useRef(false)

  // The first field of the new type takes the focus when it appears. With the arrow keys, the focus stays on the tabs.
  useEffect(() => {
    if (!byKeyboard.current) return
    byKeyboard.current = false
    ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
  }, [value])

  const onKeyDown = (e: KeyboardEvent) => {
    const step = KEY_STEPS[e.key]
    if (!step || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    byKeyboard.current = true
    const next = PROTOCOLS.at((PROTOCOLS.indexOf(value) + step) % PROTOCOLS.length)
    if (next) onChange(next)
  }

  return (
    <div ref={ref} role="radiogroup" aria-label={t('Connection type')} className="grid grid-cols-7 gap-1" data-testid="session-protocol" onKeyDown={onKeyDown}>
      {PROTOCOLS.map((p) => {
        const Icon = PROTOCOL_ICONS[p]
        const selected = p === value
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            title={t(PROTOCOL_LABELS[p])}
            data-testid={`session-protocol-${p}`}
            onClick={() => {
              if (!selected) onChange(p)
            }}
            className={cn(
              'flex h-[52px] min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors',
              selected ? 'bg-segment text-accent ring-1 ring-accent/45 ring-inset' : 'text-fg-2 hover:bg-hover hover:text-fg'
            )}
          >
            <Icon size={17} strokeWidth={2} aria-hidden />
            {t(PROTOCOL_NAMES[p])}
          </button>
        )
      })}
    </div>
  )
}
