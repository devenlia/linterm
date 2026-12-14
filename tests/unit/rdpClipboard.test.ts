import { describe, expect, it } from 'vitest'
import { needsSyncBeforePaste, sameClipboardText } from '../../src/shared/rdpClipboard'

describe('sameClipboardText', () => {
  it('ignores line ending differences', () => {
    expect(sameClipboardText('Get-Service\r\nGet-Process', 'Get-Service\nGet-Process')).toBe(true)
  })
  it('treats missing text as different', () => {
    expect(sameClipboardText('a', null)).toBe(false)
    expect(sameClipboardText(undefined, 'a')).toBe(false)
  })
  it('compares the content', () => {
    expect(sameClipboardText('Get-Service', 'Get-Process')).toBe(false)
  })
})

describe('needsSyncBeforePaste', () => {
  it('offers text copied locally since the last paste', () => {
    expect(needsSyncBeforePaste('Get-Service', null, null)).toBe(true)
    expect(needsSyncBeforePaste('Get-Service', 'Get-Process', null)).toBe(true)
  })
  it('skips text that is already on the remote computer', () => {
    expect(needsSyncBeforePaste('Get-Service\r\n', 'Get-Service\n', null)).toBe(false)
  })
  it('skips text that came from a remote computer', () => {
    expect(needsSyncBeforePaste('Get-Service', null, 'Get-Service')).toBe(false)
  })
  it('skips an empty clipboard', () => {
    expect(needsSyncBeforePaste('', null, null)).toBe(false)
  })
})
