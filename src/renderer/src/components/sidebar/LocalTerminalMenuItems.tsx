import type * as ContextMenu from '@radix-ui/react-context-menu'
import type * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Plus, Settings2, SquareTerminal } from 'lucide-react'
import { shortcutLabel } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { useLocalShells } from '@/stores/localShells'
import { useTabs } from '@/stores/tabs'
import { Kbd, menuItemClass, menuSeparatorClass } from '../ui'
import { t } from '@shared/i18n'

/**
 * Entries of the menu at the local terminal in the sidebar (context menu and "…" button):
 * a new terminal with the default shell, one entry per installed shell and the default shell setting.
 */
export function LocalTerminalMenuItems({
  Item,
  Separator
}: {
  Item: typeof DropdownMenu.Item | typeof ContextMenu.Item
  Separator: typeof DropdownMenu.Separator | typeof ContextMenu.Separator
}) {
  const shells = useLocalShells((s) => s.shells)
  return (
    <>
      <Item className={menuItemClass} onSelect={() => useTabs.getState().openLocal()} data-testid="local-menu-new">
        <Plus size={14} /> {t('New local terminal')} <Kbd>{shortcutLabel('L')}</Kbd>
      </Item>
      {shells.length > 0 && <Separator className={menuSeparatorClass} />}
      {shells.map((shell) => (
        <Item key={shell.id} className={menuItemClass} onSelect={() => useTabs.getState().openLocal(undefined, shell.id)} data-testid={`local-menu-shell-${shell.label}`}>
          <SquareTerminal size={14} /> <span className="truncate">{t('New terminal with {shell}', { shell: shell.label })}</span>
        </Item>
      ))}
      <Separator className={menuSeparatorClass} />
      <Item className={menuItemClass} onSelect={() => useDialogs.getState().setSettingsOpen(true, 'terminal')} data-testid="local-menu-settings">
        <Settings2 size={14} /> {t('Select default shell …')}
      </Item>
    </>
  )
}
