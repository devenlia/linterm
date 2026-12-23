import type { PromptEvent } from './types'

/** Prompts that belong to the login of a connection. They are shown in its tab; the others need a decision and stay dialogs. */
export function isLoginPrompt(prompt: PromptEvent): boolean {
  switch (prompt.request.kind) {
    case 'username':
    case 'password':
    case 'passphrase':
    case 'token':
    case 'keyboardInteractive':
      return true
    default:
      return false
  }
}

/** The tab that shows the login: tabs can share a connection, but its login is entered once. Prefers the active tab. */
export function loginTab(connId: string, tabs: readonly { id: string; connId: string }[], active: string | undefined): string | undefined {
  const own = tabs.filter((tab) => tab.connId === connId)
  return (own.find((tab) => tab.id === active) ?? own[0])?.id
}
