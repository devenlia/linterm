import clsx, { type ClassValue } from 'clsx'
import type { SessionColor } from '@shared/types'

export const cn = (...classes: ClassValue[]): string => clsx(classes)

export const api = window.linterm

export const isMac = api.platform === 'darwin'

export const SESSION_COLOR_HEX: Record<SessionColor, string | null> = {
  none: null,
  red: '#ff3b30',
  orange: '#ff9500',
  yellow: '#ffcc00',
  green: '#34c759',
  teal: '#30b0c7',
  blue: '#007aff',
  purple: '#af52de',
  pink: '#ff2d55',
  gray: '#8e8e93'
}

export const SESSION_COLOR_LABEL: Record<SessionColor, string> = {
  none: 'Keine',
  red: 'Rot',
  orange: 'Orange',
  yellow: 'Gelb',
  green: 'Grün',
  teal: 'Türkis',
  blue: 'Blau',
  purple: 'Lila',
  pink: 'Pink',
  gray: 'Grau'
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
  return `${v.toLocaleString('de-DE', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`
}

const dateFmt = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' })
export function formatDate(ms: number): string {
  if (!ms) return '–'
  return dateFmt.format(new Date(ms))
}

/** Sichtbare Tastenkürzel-Beschriftung. */
export function shortcutLabel(key: string): string {
  return isMac ? `⌘${key}` : `Strg+⇧+${key}`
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
