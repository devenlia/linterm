import * as ContextMenu from '@radix-ui/react-context-menu'
import { ChevronRight, Settings2, Zap } from 'lucide-react'
import { cn } from '@/lib/util'
import { provides } from '@/lib/provides'
import { useActions } from '@/stores/actions'
import { useBlocked } from '@/stores/policy'
import { useDialogs, type ActionTarget } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { connOfTerm } from '@/stores/tabs'
import { actionPlatform, protocolForPlatform } from '@shared/actions'
import { menuContentClass, menuItemClass, menuSeparatorClass } from './ui'
import { t } from '@shared/i18n'

/** Untermenü „Aktion ausführen“ (Session-Baum, Terminal). */
export function ActionSubmenu({ target, disabled }: { target: ActionTarget; disabled?: boolean }) {
  const all = useActions((s) => s.actions)
  const blocked = useBlocked('actions')
  // Only actions that can run on the target: shell scripts on SSH sessions, Windows actions on RDP sessions
  const protocols = new Set<string>(
    target.kind === 'sessions'
      ? target.sessionIds.map((id) => getSession(id)?.config.protocol ?? '')
      : connOfTerm(target.termId)?.kind === 'ssh'
        ? ['ssh']
        : []
  )
  if (!provides('actions')) return null
  const actions = all.filter((a) => protocols.has(protocolForPlatform(actionPlatform(a))))
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger className={menuItemClass} disabled={disabled || blocked} data-testid="action-submenu">
        <Zap size={14} /> {t('Run action')}
        <ChevronRight size={13} className="ml-auto" />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent className={cn(menuContentClass, 'max-h-[60vh] overflow-y-auto')} sideOffset={4}>
          {actions.map((a) => (
            <ContextMenu.Item
              key={a.id}
              className={menuItemClass}
              onSelect={() => useDialogs.getState().setRunAction({ actionId: a.id, target })}
              data-testid={`run-action-${a.name}`}
            >
              <Zap size={14} /> <span className="truncate">{a.name || t('Untitled')}</span>
            </ContextMenu.Item>
          ))}
          {actions.length === 0 && (
            <ContextMenu.Item className={menuItemClass} disabled>
              {t('No actions')}
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().openActionsManager()} data-testid="manage-actions">
            <Settings2 size={14} /> {t('Manage actions …')}
          </ContextMenu.Item>
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  )
}
