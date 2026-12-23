import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Cable, ChevronRight } from 'lucide-react'
import { portLabel } from '@shared/serial'
import { cn } from '@/lib/util'
import { openSerialPort, useSerialPorts } from '@/stores/serialPorts'
import { menuContentClass, menuItemClass } from './ui'
import { t } from '@shared/i18n'

/** Submenu "Serial port" with every port of this computer, also those without a USB device */
export function SerialPortSubmenu() {
  const ports = useSerialPorts((s) => s.ports)
  return (
    <DropdownMenu.Sub onOpenChange={(open) => open && void useSerialPorts.getState().refresh()}>
      <DropdownMenu.SubTrigger className={menuItemClass} data-testid="serial-submenu">
        <Cable size={14} /> {t('Serial port')}
        <ChevronRight size={13} className="ml-auto" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent className={cn(menuContentClass, 'max-h-[60vh] overflow-y-auto')} sideOffset={4}>
          {ports.map((port) => (
            <DropdownMenu.Item key={port.path} className={menuItemClass} onSelect={() => openSerialPort(port)} data-testid={`serial-menu-${portLabel(port.path)}`}>
              <span className="shrink-0">{portLabel(port.path)}</span>
              {port.name && <span className="max-w-56 truncate text-fg-3">{port.name}</span>}
            </DropdownMenu.Item>
          ))}
          {ports.length === 0 && (
            <DropdownMenu.Item className={menuItemClass} disabled>
              {t('No serial ports found')}
            </DropdownMenu.Item>
          )}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}
