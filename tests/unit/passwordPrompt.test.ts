import { describe, expect, it } from 'vitest'
import { isPasswordPrompt, lastLine, PasswordPromptTracker } from '@shared/passwordPrompt'

describe('isPasswordPrompt', () => {
  it('detects sudo, su and PAM prompts', () => {
    expect(isPasswordPrompt('[sudo] password for alice: ')).toBe(true)
    expect(isPasswordPrompt('[sudo] Passwort für alice: ')).toBe(true)
    expect(isPasswordPrompt('Password:')).toBe(true)
    expect(isPasswordPrompt('Kennwort: ')).toBe(true)
    expect(isPasswordPrompt('[sudo] mot de passe de alice : ')).toBe(true)
  })

  it('ignores other lines', () => {
    expect(isPasswordPrompt('')).toBe(false)
    // nested SSH login to another host
    expect(isPasswordPrompt("alice@example.com's password: ")).toBe(false)
    expect(isPasswordPrompt('Enter passphrase for key \'/home/alice/.ssh/id_ed25519\': ')).toBe(false)
    expect(isPasswordPrompt('alice@host:~$ ')).toBe(false)
    expect(isPasswordPrompt('$ echo password')).toBe(false)
    expect(isPasswordPrompt('Enter password: for nothing')).toBe(false)
    expect(isPasswordPrompt(`${'x'.repeat(300)} password:`)).toBe(false)
  })
})

describe('lastLine', () => {
  it('returns the current line without escape sequences', () => {
    expect(lastLine('Welcome\r\n$ sudo id\r\n\x1b[1;31m[sudo] password for alice:\x1b[0m ')).toBe('[sudo] password for alice: ')
    expect(lastLine('\x1b]0;title\x07Password: ')).toBe('Password: ')
    expect(lastLine('progress 10%\rprogress 20%')).toBe('progress 20%')
  })
})

describe('PasswordPromptTracker', () => {
  it('reports changes of the prompt state only', () => {
    const t = new PasswordPromptTracker()
    expect(t.output('$ ')).toBeNull()
    expect(t.output('sudo id\r\n[sudo] password for alice: ')).toBe(true)
    expect(t.active).toBe(true)
    expect(t.output('')).toBeNull()
    expect(t.output('\r\nuid=0(root)\r\n$ ')).toBe(false)
    expect(t.active).toBe(false)
  })

  it('offers the saved password once per prompt and not again after it was rejected', () => {
    const t = new PasswordPromptTracker()
    t.output('[sudo] password for alice: ')
    expect(t.markSent()).toBe(false)
    expect(t.active).toBe(false)
    // sudo asks again: the password was not accepted
    expect(t.output('\r\nSorry, try again.\r\n[sudo] password for alice: ')).toBeNull()
    expect(t.active).toBe(false)
    expect(t.rejected).toBe(true)
    // the user types: offered again
    expect(t.input()).toBe(true)
    expect(t.rejected).toBe(false)
  })

  it('handles prompts split across chunks and keeps only a bounded tail', () => {
    const t = new PasswordPromptTracker()
    t.output('x'.repeat(10_000))
    t.output('\r\n[sudo] pass')
    expect(t.active).toBe(false)
    expect(t.output('word for alice: ')).toBe(true)
  })

  it('never reports a prompt for an empty or plain shell prompt', () => {
    const t = new PasswordPromptTracker()
    expect(t.input()).toBeNull()
    expect(t.markSent()).toBeNull()
    expect(t.output('Password: is not needed here\r\n$ ')).toBeNull()
  })
})
