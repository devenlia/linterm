import * as ContextMenu from '@radix-ui/react-context-menu'
import { Cable, EyeOff, Play, Save, Settings2 } from 'lucide-react'
import { DEFAULT_SERIAL_OPTIONS, portLabel, type SerialPort } from '@shared/serial'
import { cn } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { openSerialPort, useSerialPorts, useSerialPortWatch } from '@/stores/serialPorts'
import { useSettings } from '@/stores/settings'
import { activeConn, serialTermOf, useTabs } from '@/stores/tabs'
import { menuContentClass, menuItemClass, menuSeparatorClass, StatusDot } from '../ui'
import { restoreFocusAfterDialog } from '@/lib/focus'
import { t } from '@shared/i18n'

/** Serial ports of the USB devices that are plugged in, below the local terminal */
export function SerialPortEntries() {
  const enabled = useSettings((s) => s.settings.showSerialPorts)
  useSerialPortWatch(enabled)
  const ports = useSerialPorts((s) => s.ports)
  if (!enabled) return null
  return ports.filter((p) => p.usb).map((port) => <PortEntry key={port.path} port={port} />)
}

function PortEntry({ port }: { port: SerialPort }) {
  const open = useTabs((s) => serialTermOf((c) => c.serial?.path === port.path && c.status === 'ready', s) !== null)
  const active = useTabs((s) => activeConn(s)?.serial?.path === port.path)
  const label = portLabel(port.path)
  const title = open ? t('Switch to {port}', { port: label }) : t('Open serial port {port}', { port: label })

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <button
          type="button"
          data-testid={`sidebar-serial-${label}`}
          title={port.name ? `${title}\n${port.name}` : title}
          onClick={() => openSerialPort(port)}
          className={cn(
            'flex h-7 w-full cursor-default items-center gap-2 rounded-md pr-2 pl-2 text-left text-[13px] outline-none select-none focus-visible:shadow-[var(--focus-ring)]',
            active ? 'bg-selected' : 'hover:bg-hover'
          )}
        >
          <span className="flex w-4 shrink-0 justify-center text-fg-2">
            <Cable size={15} />
          </span>
          <span className="max-w-[60%] shrink-0 truncate">{label}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-fg-3">{port.name}</span>
          {open && (
            <span className="flex" data-testid="serial-open">
              <StatusDot status="ready" />
            </span>
          )}
        </button>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass} data-testid="serial-context" onCloseAutoFocus={restoreFocusAfterDialog}>
          <ContextMenu.Item className={menuItemClass} onSelect={() => openSerialPort(port)}>
            <Play size={14} /> {open ? t('Switch to tab') : t('Open')}
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setSerialDialog({ mode: 'edit', port })} data-testid="serial-settings">
            <Settings2 size={14} /> {t('Port settings …')}
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItemClass}
            data-testid="serial-save-session"
            onSelect={() =>
              useDialogs.getState().openSessionEditor({
                mode: 'create',
                parentId: null,
                prefill: {
                  protocol: 'serial',
                  host: port.path,
                  name: port.name,
                  serialDevice: port.deviceKey,
                  serial: useSettings.getState().settings.serialDevices[port.deviceKey] ?? DEFAULT_SERIAL_OPTIONS
                }
              })
            }
          >
            <Save size={14} /> {t('Save as session …')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => useSettings.getState().update({ showSerialPorts: false })} data-testid="serial-hide">
            <EyeOff size={14} /> {t('Do not show serial ports here')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
