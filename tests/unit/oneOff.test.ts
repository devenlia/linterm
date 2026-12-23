import { describe, expect, it } from 'vitest'
import { isOneOffId, oneOffId, oneOffSession, parseTarget } from '@shared/oneOff'

describe('parseTarget', () => {
  it('recognizes hosts with user name and port', () => {
    expect(parseTarget('alice@192.0.2.1')).toEqual({ username: 'alice', host: '192.0.2.1', port: undefined })
    expect(parseTarget(' web.example.com:2222 ')).toEqual({ username: '', host: 'web.example.com', port: 2222 })
    expect(parseTarget('alice@[2001:db8::1]:22')).toEqual({ username: 'alice', host: '2001:db8::1', port: 22 })
  })

  it('treats plain words and invalid input as a search', () => {
    for (const text of ['web01', 'two words', 'a@b@c', 'host:0', 'host:70000', '-oProxyCommand=x y', '']) expect(parseTarget(text)).toBeNull()
  })
})

describe('one-off sessions', () => {
  it('derives the same session from the ID', () => {
    for (const text of ['alice@192.0.2.1', 'web.example.com:2222', 'DOM\\alice%1@example.com', 'alice@[2001:db8::1]:2222']) {
      const target = parseTarget(text)!
      const id = oneOffId(target)!
      expect(isOneOffId(id)).toBe(true)
      expect(oneOffSession(id)).toMatchObject({ id, name: text, config: { protocol: 'ssh', host: target.host, username: target.username, port: target.port ?? 22 } })
    }
  })

  it('rejects other and malformed IDs', () => {
    for (const id of ['abc', 'once:', 'once:alice@', 'once:alice@host:0', 'once:%E0%A4%A@host:22', `once:a@${'x'.repeat(300)}:22`]) expect(oneOffSession(id)).toBeUndefined()
    expect(oneOffId({ username: 'x'.repeat(300), host: 'example.com' })).toBeNull()
  })
})
