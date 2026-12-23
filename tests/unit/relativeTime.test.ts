import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@shared/i18n'
import { formatAgo, formatFileDate } from '@shared/relativeTime'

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

describe('formatFileDate', () => {
  const now = new Date(2026, 11, 23, 18, 0).getTime()
  const at = (...args: [number, number, number, number, number]): string => formatFileDate(new Date(...args).getTime(), now)

  it('shows the time for today, and gets shorter the older the file is', () => {
    expect(at(2026, 11, 23, 14, 32)).toMatch(/^today .*2:32/i)
    expect(at(2026, 11, 22, 23, 59)).toMatch(/^yesterday$/i)
    expect(at(2026, 11, 12, 8, 0)).toMatch(/12/)
    expect(at(2026, 11, 12, 8, 0)).not.toContain('2026')
    expect(at(2024, 2, 1, 8, 0)).toContain('2024')
  })

  it('shows times in the future as a date and an unknown time as nothing', () => {
    expect(at(2027, 0, 2, 8, 0)).toContain('2027')
    expect(formatFileDate(0, now)).toBe('')
  })
})
