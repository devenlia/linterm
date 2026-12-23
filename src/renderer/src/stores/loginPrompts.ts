import { isLoginPrompt, loginTab } from '@shared/loginPrompts'
import type { PromptEvent } from '@shared/types'
import { useDialogs } from './dialogs'
import { activeTermId, allTermIds, useTabs } from './tabs'

type TabsState = ReturnType<typeof useTabs.getState>

function tabFor(prompt: PromptEvent, s: TabsState): string | undefined {
  if (!isLoginPrompt(prompt)) return undefined
  const tabs = allTermIds(s).map((id) => ({ id, connId: s.terms[id]?.connId ?? '' }))
  return loginTab(prompt.connId, tabs, s.activeGroupId ? s.groups[s.activeGroupId]?.active : undefined)
}

/** Login that is shown in this tab */
export function useLoginPrompt(termId: string): PromptEvent | undefined {
  const connId = useTabs((s) => s.terms[termId]?.connId)
  const prompt = useDialogs((s) => s.sshPrompts.find((p) => p.connId === connId && isLoginPrompt(p)))
  const here = useTabs((s) => !!prompt && tabFor(prompt, s) === termId)
  return here ? prompt : undefined
}

/** Whether the connection of this tab waits for its login */
export function useWaitsForLogin(termId: string): boolean {
  const connId = useTabs((s) => s.terms[termId]?.connId)
  return useDialogs((s) => s.sshPrompts.some((p) => p.connId === connId && isLoginPrompt(p)))
}

/** After a login: opens the next tab that waits for one, so that several connections can be started one after another */
export function showNextLogin(): void {
  const s = useTabs.getState()
  for (const prompt of useDialogs.getState().sshPrompts) {
    const termId = tabFor(prompt, s)
    if (!termId) continue
    if (termId !== activeTermId()) s.activate(termId)
    return
  }
}
