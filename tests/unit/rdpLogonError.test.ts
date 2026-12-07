import { describe, expect, it } from 'vitest'
import { rdpLogonError } from '@shared/rdpLogonError'

// Error texts as IronRDP reports them when the server answers the CredSSP request with an NTSTATUS code
const credssp = (status: string): string => `CredSSP: InvalidToken: CredSSP server returned an error status; status is ${status}`

describe('RDP login errors', () => {
  it('explains a login type that the account is not granted', () => {
    const r = rdpLogonError(credssp('STATUS_LOGON_TYPE_NOT_GRANTED [0xc000015b]'))
    expect(r?.message).toMatch(/^The server accepted the credentials, but the account is not permitted to log in this way\./)
    expect(r?.message).toContain('“Remote Desktop Users”')
    // The password was correct: keep a stored password
    expect(r?.auth).toBe(false)
  })

  it('asks for the password again only if it is wrong or no longer valid', () => {
    expect(rdpLogonError(credssp('STATUS_LOGON_FAILURE [0xc000006d]'))).toEqual({ message: 'Login failed. Check the username, domain and password.', auth: true })
    expect(rdpLogonError(credssp('STATUS_PASSWORD_EXPIRED [0xc0000071]'))?.auth).toBe(true)
    expect(rdpLogonError(credssp('STATUS_PASSWORD_MUST_CHANGE [0xc0000224]'))?.auth).toBe(true)
    expect(rdpLogonError(credssp('STATUS_ACCOUNT_LOCKED_OUT [0xc0000234]'))).toMatchObject({ auth: false })
    expect(rdpLogonError(credssp('STATUS_ACCOUNT_DISABLED [0xc0000072]'))?.message).toContain('The account is disabled.')
  })

  it('recognizes the code without the name and the name without the code', () => {
    expect(rdpLogonError(credssp('[0xC0000193]'))?.message).toContain('The account has expired.')
    expect(rdpLogonError(credssp('STATUS_NTLM_BLOCKED'))?.message).toContain('NTLM')
  })

  it('names unknown status codes instead of showing the internal error text', () => {
    expect(rdpLogonError(credssp('STATUS_SOMETHING_NEW [0xc0001234]'))?.message).toBe('The server refused the login (STATUS_SOMETHING_NEW, 0xc0001234).')
  })

  it('ignores errors without a status code', () => {
    expect(rdpLogonError('websocket closed')).toBeNull()
    expect(rdpLogonError('Not enough bytes to decode')).toBeNull()
  })
})
