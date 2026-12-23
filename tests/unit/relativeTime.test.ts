import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@shared/i18n'
import { formatAgo } from '@shared/relativeTime'

const now = new Date(2026, 5, 17, 15, 0).getTime()
const at = (day: number, hour: number, minute = 0): string => formatAgo(new Date(2026, 5, day, hour, minute).getTime(), now)

describe('formatAgo', () => {
  afterEach(() => setLocale('en'))

  it('uses minutes, hours, days and then the date', () => {
    expect(at(17, 14, 55)).toBe('5 minutes ago')
    expect(at(17, 12)).toBe('3 hours ago')
    // Another calendar day, even when it is less than 24 hours ago
    expect(at(16, 20)).toBe('yesterday')
    expect(at(14, 9)).toBe('3 days ago')
    expect(at(1, 9)).toBe('6/1/2026')
  })

  it('shows less than an hour in minutes across midnight and never a time in the future', () => {
    const midnight = new Date(2026, 5, 17, 0, 10).getTime()
    expect(formatAgo(midnight - 20 * 60_000, midnight)).toBe('20 minutes ago')
    expect(formatAgo(now + 5000, now)).toBe('this minute')
  })

  it('follows the language', () => {
    setLocale('de')
    expect(at(16, 9)).toBe('gestern')
  })
})
