import { localeTag } from './i18n'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** How long ago something was, e.g. "5 minutes ago", "yesterday"; the date after a week */
export function formatAgo(time: number, now = Date.now()): string {
  const ago = Math.max(0, now - time)
  const format = new Intl.RelativeTimeFormat(localeTag(), { numeric: 'auto' })
  if (ago < HOUR) return format.format(-Math.floor(ago / MINUTE), 'minute')
  const midnight = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0)
  // Rounded, because days have 23 or 25 hours when the clocks change
  const days = Math.round((midnight(now) - midnight(time)) / DAY)
  if (days === 0) return format.format(-Math.floor(ago / HOUR), 'hour')
  if (days < 7) return format.format(-days, 'day')
  return new Date(time).toLocaleDateString(localeTag())
}

/** Short date for file lists: "today 14:32", "yesterday", "Dec 12", and the full date for other years */
export function formatFileDate(time: number, now = Date.now()): string {
  if (!time) return ''
  const locale = localeTag()
  const date = new Date(time)
  const today = new Date(now)
  const midnight = (d: Date): number => new Date(d).setHours(0, 0, 0, 0)
  const days = Math.round((midnight(today) - midnight(date)) / DAY)
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (days === 0) return `${relative.format(0, 'day')} ${date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
  if (days === 1) return relative.format(-1, 'day')
  if (date.getFullYear() === today.getFullYear()) return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
}
