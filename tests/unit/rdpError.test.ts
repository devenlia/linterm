import { describe, expect, it } from 'vitest'
import { rdpEndMessage, rdpErrorMessage } from '@shared/rdpError'

const failure = (text: string, more: Partial<Parameters<typeof rdpErrorMessage>[0]> = {}): { message: string; auth: boolean } =>
  rdpErrorMessage({ kind: 0, text, connected: false, ...more })

describe('RDP error messages', () => {
  it('never shows the text of IronRDP', () => {
    const text =
      '[ConnectionActivation::CapabilitiesExchange] reason: unexpected Share Control PDU during capabilities exchange: got Data PDU wrapping Save session info PDU (expected Server Demand Active PDU)'
    expect(failure(text).message).toMatch(/^The remote desktop connection could not be established\. The server may still be starting/)
    expect(failure(text, { connected: true }).message).toMatch(/^The remote desktop session was interrupted by an error\./)
    expect(failure('').message).toMatch(/^The remote desktop connection could not be established\./)
  })

  it('explains a reason of the server while connecting', () => {
    const text = '[ServerSetErrorInfo] reason: server returned error info: [Protocol independent error] The remote server is busy rebooting'
    expect(failure(text)).toEqual({ message: 'The server is restarting. Connect again when it is available.', auth: false })
  })

  it('keeps the messages for logins, the proxy and lost connections', () => {
    expect(failure('CredSSP: status is STATUS_LOGON_FAILURE [0xc000006d]').auth).toBe(true)
    expect(failure('x', { kind: 2 }).auth).toBe(true)
    expect(failure('x', { kind: 3 }).message).toMatch(/^Access denied\./)
    expect(failure('x', { kind: 5, proxyMessage: 'Host not found.' }).message).toBe('Host not found.')
    expect(failure('x', { proxyMessage: 'Host not found.' }).message).toBe('Host not found.')
    expect(failure('Not enough bytes to decode').message).toBe('The connection to the server ended unexpectedly.')
  })
})

describe('end of an RDP session', () => {
  it.each([
    ['[Protocol independent error] The idle session limit timer on the server has elapsed', /time limit for idle sessions/],
    ['[Protocol independent error] Another user connected to the server, forcing the disconnection of the current connection', /^Another connection took over/],
    ['[Protocol independent error] The disconnection was due to a forced logoff initiated by an administrative tool on the server in another session', /signed the user out/],
    ['[Protocol independent error] The disconnection was initiated by an administrative tool on the server in another session', /disconnected by an administrator/],
    ['[Protocol independent error] The session was disconnected because it was locked', /because it was locked/],
    ['[Protocol independent licensing error] There are no Client Access Licenses available for the target remote computer', /^No Remote Desktop license/],
    ['[Protocol independent licensing error] The client prematurely ended the licensing protocol', /licensing/],
    ['[Protocol independent connection broker error] The target endpoint could not be found', /Connection Broker/],
    ['[RDP specific code]: Unknown pduType2 field in a received Share Data Header', /protocol error/],
    ['[Unknown error info] 0x0000ABCD', /\(code 0x0000ABCD\)/]
  ])('%s', (reason, expected) => {
    expect(rdpEndMessage(reason)).toMatch(expected)
  })

  it('has no reason to show for a normal end', () => {
    for (const reason of [
      '',
      'user initiated disconnect',
      'server initiated disconnect',
      'channel purged',
      '[Protocol independent error] No error has occurred',
      '[Protocol independent error] The disconnection was initiated by the user logging off his or her session on the server',
      "[Protocol independent error] The disconnection was initiated by an administrative tool on the server running in the user's session"
    ])
      expect(rdpEndMessage(reason)).toBe('RDP session ended.')
  })
})
