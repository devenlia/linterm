import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { COMMON_BAUD_RATES, framing } from '@shared/serial'
import { api, cn } from '@/lib/util'
import { focusPane } from '@/lib/terminals'
import { useDialogs } from '@/stores/dialogs'
import { activeTermId, updateSerial, type Conn } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { FLOW_LABELS } from './SerialFields'
import { menuContentClass, menuItemClass, menuSeparatorClass, Tip } from './ui'
import { t } from '@shared/i18n'

const buttonClass = 'flex h-5 shrink-0 items-center gap-1 rounded px-1.5 hover:bg-hover hover:text-fg data-[state=open]:bg-active'

/** Status bar of an open serial port: speed, data format, break and control lines */
export function SerialControls({ conn }: { conn: Conn }) {
  // Both are on when a port is opened
  const [lines, setLines] = useState({ dtr: true, rts: true })
  const termId = activeTermId()
  const options = conn.serial?.options
  if (!options || !termId) return null
  const rates = [...new Set<number>([...COMMON_BAUD_RATES, options.baudRate])].sort((a, b) => a - b)

  const sendBreak = async (): Promise<void> => {
    const res = await api.serial.sendBreak(termId)
    if (!res.ok) toast.error(t('The break signal was not sent.'), res.error)
    focusPane(termId)
  }
  const toggle = async (line: 'dtr' | 'rts'): Promise<void> => {
    const next = { ...lines, [line]: !lines[line] }
    const res = await api.serial.setLines(termId, next.dtr, next.rts)
    if (res.ok) setLines(next)
    else toast.error(t('The control line was not changed.'), res.error)
    focusPane(termId)
  }

  return (
    <div className="flex min-w-0 items-center gap-1" data-testid="serial-controls">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className={buttonClass} title={t('Speed (baud)')} data-testid="serial-speed">
            {t('{rate} baud', { rate: options.baudRate })} <ChevronDown size={11} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            side="top"
            align="start"
            sideOffset={4}
            className={menuContentClass}
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              if (!useDialogs.getState().serialDialog) focusPane(termId)
            }}
          >
            {rates.map((rate) => (
              <DropdownMenu.Item key={rate} className={menuItemClass} data-testid={`serial-speed-${rate}`} onSelect={() => void updateSerial(termId, { ...options, baudRate: rate })}>
                <Check size={14} className={cn(rate !== options.baudRate && 'invisible')} /> {rate}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className={menuSeparatorClass} />
            <DropdownMenu.Item className={menuItemClass} data-testid="serial-speed-settings" onSelect={() => useDialogs.getState().setSerialDialog({ mode: 'tab', termId })}>
              <Settings2 size={14} /> {t('Port settings …')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <button type="button" className={buttonClass} title={t('Data bits, parity and stop bits')} data-testid="serial-framing" onClick={() => useDialogs.getState().setSerialDialog({ mode: 'tab', termId })}>
        {framing(options)}
        {options.flowControl !== 'none' && ` · ${FLOW_LABELS[options.flowControl]}`}
      </button>
      <span className="mx-1 h-3.5 w-px bg-line-strong" />
      {(['dtr', 'rts'] as const).map((line) => {
        const name = line.toUpperCase()
        const label = lines[line] ? t('Turn {line} off', { line: name }) : t('Turn {line} on', { line: name })
        return (
          <Tip key={line} label={label} side="top">
            <button type="button" aria-label={label} aria-pressed={lines[line]} className={buttonClass} data-testid={`serial-${line}`} onClick={() => void toggle(line)}>
              <span className={cn('h-1.5 w-1.5 rounded-full', lines[line] ? 'bg-success' : 'bg-line-strong')} /> {name}
            </button>
          </Tip>
        )
      })}
      <button type="button" className={buttonClass} onClick={() => void sendBreak()} data-testid="serial-break">
        {t('Send break')}
      </button>
    </div>
  )
}
