import clsx, { type ClassValue } from 'clsx'
import type { SessionColor } from '@shared/types'
import { localeTag, t, tk } from '@shared/i18n'

export const cn = (...classes: ClassValue[]): string => clsx(classes)

export const api = window.linterm

export const isMac = api.platform === 'darwin'
export const isWindows = api.platform === 'win32'

export const SESSION_COLOR_HEX: Record<SessionColor, string> = {
  gray: '#94a3b8',
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#eab308',
  green: '#22c55e',
  teal: '#14b8a6',
  blue: '#3b82f6',
  purple: '#a855f7',
  pink: '#ec4899'
}

/** Share of the session color in the background of a tab. On dark backgrounds the same share looks much stronger. */
const TAB_TINT = { light: { active: 33, rest: 20 }, dark: { active: 23, rest: 13 } }
/** Bright colors stand out more on dark backgrounds; gray needs more to differ from the light tab bar */
const TAB_TINT_FACTOR: Record<'light' | 'dark', Partial<Record<SessionColor, number>>> = {
  light: { gray: 1.8 },
  dark: { green: 0.75, teal: 0.75, yellow: 0.75 }
}

/** Background of a tab: a little of the session color */
export function tabColor(color: SessionColor | undefined, state: 'active' | 'rest', background: string, dark: boolean): string {
  const hex = color && SESSION_COLOR_HEX[color]
  if (!hex) return background
  const mode = dark ? 'dark' : 'light'
  const share = Math.round(TAB_TINT[mode][state] * (TAB_TINT_FACTOR[mode][color] ?? 1))
  return `color-mix(in srgb, ${hex} ${share}%, ${background})`
}

/** Share of the color of the active tab that is left where the terminal begins, when no header continues it */
const TAB_GLOW = 0.67

/** Color at the edge between the active tab and its terminal; `flow`: how much of the header is visible, 0 to 1 */
export function tabEdgeColor(activeColor: string, background: string, flow: number): string {
  return `color-mix(in srgb, ${activeColor} ${Math.round((flow + TAB_GLOW * (1 - flow)) * 100)}%, ${background})`
}

/** Color of the active tab of a remote desktop, also used for the line below the tab bar */
export const rdpTabColor = (color: SessionColor | undefined, dark: boolean): string => tabColor(color, 'active', 'var(--bg-content)', dark)

export const SESSION_COLOR_LABEL: Record<SessionColor, string> = {
  gray: tk('Gray'),
  red: tk('Red'),
  orange: tk('Orange'),
  yellow: tk('Yellow'),
  green: tk('Green'),
  teal: tk('Teal'),
  blue: tk('Blue'),
  purple: tk('Purple'),
  pink: tk('Pink')
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '–'
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toLocaleString(localeTag(), { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`
}

/** Rough remaining time: "40 s", "3 min", "2 h 5 min" */
export function formatDuration(seconds: number): string {
  const s = Math.max(1, Math.round(seconds))
  if (s < 60) return `${s} s`
  const min = Math.round(s / 60)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

export function formatDate(ms: number): string {
  if (!ms) return '–'
  return new Intl.DateTimeFormat(localeTag(), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms))
}

/** Sichtbare Tastenkürzel-Beschriftung. */
export function shortcutLabel(key: string): string {
  return isMac ? `⌘${key}` : `${t('Ctrl')}+⇧+${key}`
}

/** Einfaches unscharfes Matching (alle Zeichen in Reihenfolge). Höher = besser, -1 = kein Treffer. */
export function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase()
  const q = query.toLowerCase().trim()
  if (!q) return 0
  const direct = t.indexOf(q)
  if (direct !== -1) return 1000 - direct - (t.length - q.length) * 0.1
  let score = 0
  let ti = 0
  let streak = 0
  for (const ch of q) {
    if (ch === ' ') continue
    const found = t.indexOf(ch, ti)
    if (found === -1) return -1
    streak = found === ti ? streak + 1 : 0
    score += 10 + streak * 5 - (found - ti)
    ti = found + 1
  }
  return score
}
