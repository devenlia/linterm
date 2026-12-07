import { describe, expect, it } from 'vitest'
import { keyringName } from '@shared/keyring'

describe('keyringName', () => {
  it('names the keyring of each platform', () => {
    expect(keyringName('win32')).toBe('Windows DPAPI')
    expect(keyringName('darwin')).toBe('macOS Keychain')
    expect(keyringName('linux', 'gnome_libsecret')).toBe('Secret Service (libsecret)')
    expect(keyringName('linux', 'kwallet5')).toBe('KWallet')
    expect(keyringName('linux', 'kwallet6')).toBe('KWallet')
    expect(keyringName('linux', 'basic_text')).toBe('basic_text')
    expect(keyringName('linux')).toBe('unknown')
  })
})
