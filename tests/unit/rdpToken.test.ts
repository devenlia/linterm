import { describe, expect, it } from 'vitest'
import { applyRdpToken, normalizeRdpToken, rdpTokenFormatFor } from '@shared/rdpToken'
import { DEFAULT_RDP_TOKEN_FORMAT, SessionConfigSchema, SettingsSchema, type RdpTokenFormat } from '@shared/types'

const creds = { username: 'alice', password: 'secret' }
const format = (f: Partial<RdpTokenFormat>): RdpTokenFormat => ({ ...DEFAULT_RDP_TOKEN_FORMAT, ...f })

describe('RDP two-factor token', () => {
  it('adds the token to the username or password', () => {
    expect(applyRdpToken(creds, '123456', format({}))).toEqual({ username: 'alice123456', password: 'secret' })
    expect(applyRdpToken(creds, '123456', format({ separator: ',' }))).toEqual({ username: 'alice,123456', password: 'secret' })
    expect(applyRdpToken(creds, '123456', format({ position: 'start', separator: ':' }))).toEqual({ username: '123456:alice', password: 'secret' })
    expect(applyRdpToken(creds, '123456', format({ target: 'password' }))).toEqual({ username: 'alice', password: 'secret123456' })
    expect(applyRdpToken(creds, '123456', format({ target: 'password', position: 'start', separator: ' ' }))).toEqual({ username: 'alice', password: '123456 secret' })
    // A domain in the username stays where it is
    expect(applyRdpToken({ username: 'CORP\\alice', password: '' }, '42', format({}))).toEqual({ username: 'CORP\\alice42', password: '' })
  })

  it('removes whitespace from the token', () => {
    expect(normalizeRdpToken(' 123 456\n')).toBe('123456')
    expect(normalizeRdpToken('   ')).toBe('')
  })

  it('asks for a token as the settings and the session say', () => {
    const own = format({ target: 'password', separator: ',' })
    const on = { rdpToken: true, rdpTokenFormat: DEFAULT_RDP_TOKEN_FORMAT }
    const off = { rdpToken: false, rdpTokenFormat: DEFAULT_RDP_TOKEN_FORMAT }
    const rdp = { protocol: 'rdp' as const }
    expect(rdpTokenFormatFor(rdp, on)).toEqual(DEFAULT_RDP_TOKEN_FORMAT)
    expect(rdpTokenFormatFor(rdp, off)).toBeNull()
    expect(rdpTokenFormatFor({ ...rdp, rdpToken: 'default' }, on)).toEqual(DEFAULT_RDP_TOKEN_FORMAT)
    expect(rdpTokenFormatFor({ ...rdp, rdpToken: 'on' }, off)).toEqual(DEFAULT_RDP_TOKEN_FORMAT)
    expect(rdpTokenFormatFor({ ...rdp, rdpToken: 'off' }, on)).toBeNull()
    expect(rdpTokenFormatFor({ ...rdp, rdpTokenFormat: own }, on)).toEqual(own)
    // Never on the logon screen of the server and never for SSH
    expect(rdpTokenFormatFor({ ...rdp, rdpToken: 'on', rdpServerLogon: true }, on)).toBeNull()
    expect(rdpTokenFormatFor({ protocol: 'ssh', rdpToken: 'on' }, on)).toBeNull()
  })

  it('loads sessions and settings without token options', () => {
    const rdp = { protocol: 'rdp', host: 'win.example.com', port: 3389, username: 'alice', auth: 'password' }
    const plain = SessionConfigSchema.parse(rdp)
    expect(plain.rdpToken).toBeUndefined()
    expect(plain.rdpTokenFormat).toBeUndefined()
    const s = SessionConfigSchema.parse({ ...rdp, rdpToken: 'on', rdpTokenFormat: { target: 'password', position: 'start', separator: ',' } })
    expect(s.rdpToken).toBe('on')
    expect(s.rdpTokenFormat).toEqual({ target: 'password', position: 'start', separator: ',' })
    // Invalid values do not discard the session
    const bad = SessionConfigSchema.parse({ ...rdp, rdpToken: 'yes', rdpTokenFormat: { target: 'x', separator: 'a\nb' } })
    expect(bad.rdpToken).toBeUndefined()
    expect(bad.rdpTokenFormat).toEqual(DEFAULT_RDP_TOKEN_FORMAT)

    const settings = SettingsSchema.parse({ theme: 'dark' })
    expect(settings.rdpToken).toBe(false)
    expect(settings.rdpTokenFormat).toEqual(DEFAULT_RDP_TOKEN_FORMAT)
    expect(SettingsSchema.parse({ rdpToken: true, rdpTokenFormat: { separator: 'x'.repeat(17) } }).rdpTokenFormat).toEqual(DEFAULT_RDP_TOKEN_FORMAT)
  })
})
