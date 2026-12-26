import type * as ContextMenu from '@radix-ui/react-context-menu'
import type * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Link2, Server, SquareTerminal } from 'lucide-react'
import type { SplitDirection } from '@shared/layout'
import { shortcutLabel } from '@/lib/util'
import { provides } from '@/lib/provides'
import { useDialogs } from '@/stores/dialogs'
import { activeConn, useTabs, type SplitTarget } from '@/stores/tabs'
import { Kbd, menuItemClass } from '../ui'
import { t } from '@shared/i18n'

/** Einträge „Gleiche Verbindung / Lokales Terminal / Andere Session …“ für Dropdown- und Kontextmenüs. */
export function SplitTargetItems({
  Item,
  split,
  direction
}: {
  Item: typeof DropdownMenu.Item | typeof ContextMenu.Item
  split: (target: SplitTarget) => void
  direction: SplitDirection
}) {
  // A serial port can only be open once
  const serial = useTabs((s) => activeConn(s)?.kind === 'serial')
  return (
    <>
      {!serial && (
        <Item className={menuItemClass} onSelect={() => split({ type: 'same' })} data-testid="split-same">
          <Link2 size={14} /> {t('Same connection')} <Kbd>{shortcutLabel(direction === 'horizontal' ? 'D' : 'E')}</Kbd>
        </Item>
      )}
      {provides('localTerminal') && (
        <Item className={menuItemClass} onSelect={() => split({ type: 'local' })} data-testid="split-local">
          <SquareTerminal size={14} /> {t('Local terminal')}
        </Item>
      )}
      <Item className={menuItemClass} onSelect={() => useDialogs.getState().setPaletteOpen(true, direction)} data-testid="split-session">
        <Server size={14} /> {t('Other session …')}
      </Item>
    </>
  )
}
