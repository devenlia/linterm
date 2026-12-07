import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ChevronRight, SquareTerminal } from 'lucide-react'
import { cn } from '@/lib/util'
import { useLocalShells } from '@/stores/localShells'
import { menuContentClass, menuItemClass } from './ui'
import { t } from '@shared/i18n'

/** Submenu "Local terminal with" listing the installed shells; hidden when there is nothing to choose. */
export function LocalShellSubmenu({ onSelect }: { onSelect: (shellId: string) => void }) {
  const shells = useLocalShells((s) => s.shells)
  if (shells.length < 2) return null
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={menuItemClass} data-testid="local-shell-submenu">
        <SquareTerminal size={14} /> {t('Local terminal with')}
        <ChevronRight size={13} className="ml-auto" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent className={cn(menuContentClass, 'max-h-[60vh] overflow-y-auto')} sideOffset={4}>
          {shells.map((shell) => (
            <DropdownMenu.Item key={shell.id} className={menuItemClass} onSelect={() => onSelect(shell.id)} data-testid={`local-shell-${shell.label}`}>
              <span className="truncate">{shell.label}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}
