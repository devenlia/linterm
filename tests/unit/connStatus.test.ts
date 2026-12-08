import { describe, expect, it } from 'vitest'
import { sessionStatuses } from '../../src/shared/connStatus'

describe('sessionStatuses', () => {
  it('includes RDP connections', () => {
    const map = sessionStatuses([{ kind: 'rdp', sessionId: 'r1', status: 'ready' }])
    expect(map.get('r1')).toBe('ready')
  })

  it('includes SSH connections', () => {
    const map = sessionStatuses([{ kind: 'ssh', sessionId: 's1', status: 'connecting' }])
    expect(map.get('s1')).toBe('connecting')
  })

  it('ignores local terminals', () => {
    const map = sessionStatuses([{ kind: 'local', sessionId: '', status: 'ready' }])
    expect(map.size).toBe(0)
  })

  it('keeps the best status over several connections of one session', () => {
    const map = sessionStatuses([
      { kind: 'rdp', sessionId: 'r1', status: 'closed' },
      { kind: 'rdp', sessionId: 'r1', status: 'ready' },
      { kind: 'rdp', sessionId: 'r1', status: 'connecting' },
      { kind: 'ssh', sessionId: 's1', status: 'idle' },
      { kind: 'ssh', sessionId: 's1', status: 'error' }
    ])
    expect(map.get('r1')).toBe('ready')
    expect(map.get('s1')).toBe('error')
  })
})
