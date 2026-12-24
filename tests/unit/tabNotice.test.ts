import { describe, expect, it } from 'vitest'
import { nextNotice } from '../../src/shared/tabNotice'

const failed = { kind: 'failed', place: 'header', text: 'web-01 is not responding.', tips: ['Check the network.'] } as const

describe('nextNotice', () => {
  it('counts failed attempts and replaces the text', () => {
    const first = nextNotice(undefined, failed, 1)
    expect(first).toMatchObject({ attempts: 1, at: 1, retrying: false, tips: ['Check the network.'] })
    const second = nextNotice({ ...first, retrying: true }, { ...failed, text: 'Refused.', tips: undefined }, 2)
    expect(second).toMatchObject({ attempts: 2, at: 2, text: 'Refused.', tips: [], retrying: false })
  })

  it('does not count a cancelled attempt', () => {
    const notice = nextNotice(nextNotice(undefined, failed, 1), { kind: 'cancelled', place: 'header', text: '' }, 2)
    expect(notice).toMatchObject({ kind: 'cancelled', attempts: 1 })
  })

  it('starts counting again after an established connection was lost', () => {
    const lost = nextNotice(nextNotice(undefined, failed, 1), { kind: 'lost', place: 'bar', text: '' }, 2)
    expect(lost.attempts).toBe(0)
    expect(nextNotice(lost, { ...failed, place: 'bar' }, 3).attempts).toBe(1)
  })
})
