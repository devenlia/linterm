import { describe, expect, it } from 'vitest'
import { isLoginPrompt, loginTab } from '@shared/loginPrompts'
import type { PromptRequest } from '@shared/types'

const prompt = (request: PromptRequest) => ({ requestId: 'r', connId: 'c', request })

describe('login prompts', () => {
  it('shows logins in the tab, but decisions about trust and rights as a dialog', () => {
    expect(isLoginPrompt(prompt({ kind: 'password', host: 'h', username: 'demo', canSave: true, retry: false }))).toBe(true)
    expect(isLoginPrompt(prompt({ kind: 'keyboardInteractive', host: 'h', name: '', instructions: '', prompts: [] }))).toBe(true)
    expect(isLoginPrompt(prompt({ kind: 'hostKey', host: 'h', port: 22, keyType: 'ssh-ed25519', fingerprint: 'f' }))).toBe(false)
    expect(isLoginPrompt(prompt({ kind: 'sudo', host: 'h', username: 'demo', canSave: true, retry: false }))).toBe(false)
    expect(isLoginPrompt(prompt({ kind: 'startCommand', host: 'h', command: 'ls', changed: false }))).toBe(false)
  })

  it('uses one tab per connection, the active one if possible', () => {
    const tabs = [
      { id: 't1', connId: 'a' },
      { id: 't2', connId: 'b' },
      { id: 't3', connId: 'b' }
    ]
    expect(loginTab('b', tabs, 't3')).toBe('t3')
    expect(loginTab('b', tabs, 't1')).toBe('t2')
    expect(loginTab('x', tabs, 't1')).toBeUndefined()
  })
})
