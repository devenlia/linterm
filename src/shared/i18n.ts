import { de } from './locales/de'

/**
 * Translations: the English text is the key (`t('Connect')`); other languages map it to their text.
 * Placeholders: `t('Connecting to {host} …', { host })`.
 * A unit test makes sure every `t('…')` in the source has a German translation.
 */

export const LANGUAGES = ['system', 'en', 'de'] as const
export type LanguagePref = (typeof LANGUAGES)[number]
export type Locale = 'en' | 'de'

const tables: Record<Exclude<Locale, 'en'>, Record<string, string>> = { de }

let current: Locale = 'en'
const listeners = new Set<(l: Locale) => void>()

/** Resolve the preference ("system" = language of the operating system) */
export function resolveLocale(pref: LanguagePref, systemLanguage: string | undefined): Locale {
  if (pref !== 'system') return pref
  return /^de\b/i.test(systemLanguage ?? '') ? 'de' : 'en'
}

export function setLocale(locale: Locale): void {
  if (locale === current) return
  current = locale
  for (const fn of listeners) fn(locale)
}

export function getLocale(): Locale {
  return current
}

export function onLocaleChange(fn: (l: Locale) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Marks text for translation without translating it yet (for fixed tables such as labels);
 * translate it later with `t(value)`.
 */
export function tk<T extends string>(text: T): T {
  return text
}

export function t(text: string, vars?: Record<string, string | number>): string {
  const translated = current === 'en' ? text : (tables[current][text] ?? text)
  if (!vars) return translated
  return translated.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

/** BCP-47 tag of the current language (for Intl formatting) */
export function localeTag(): string {
  return current === 'de' ? 'de-DE' : 'en-US'
}

/** Number formatting for the current language (e.g. 1,5 vs. 1.5) */
export function formatNumber(n: number, digits = 0): string {
  return n.toLocaleString(localeTag(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
