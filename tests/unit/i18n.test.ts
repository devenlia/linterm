import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { de } from '@shared/locales/de'
import { resolveLocale, setLocale, t } from '@shared/i18n'

/** All source files */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return files(p)
    return /\.tsx?$/.test(name) && !p.includes('locales') && !p.endsWith('i18n.ts') ? [p] : []
  })
}

/** Reads the JS string literal starting at `i` (quote at s[i]); returns its value and end index. */
function readLiteral(s: string, i: number): { value: string; end: number } | null {
  const quote = s[i]
  if (quote !== "'" && quote !== '"') return null
  let value = ''
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j]!
    if (c === '\\') {
      value += s[++j]
      continue
    }
    if (c === quote) return { value, end: j + 1 }
    value += c
  }
  return null
}

/** Every `t('…')` / `tk('…')` in the source: literal keys, plus calls with a non-literal argument */
function collectKeys(): { keys: Map<string, string>; dynamic: string[] } {
  const keys = new Map<string, string>()
  const dynamic: string[] = []
  for (const file of files(join(__dirname, '../../src'))) {
    const src = readFileSync(file, 'utf8')
    const re = /(?<![\w.])tk?\(\s*/g
    let m: RegExpExecArray | null
    while ((m = re.exec(src))) {
      const at = m.index + m[0].length
      const lit = readLiteral(src, at)
      const line = src.slice(0, m.index).split('\n').length
      if (lit) keys.set(lit.value, `${file}:${line}`)
      else dynamic.push(`${file}:${line}: ${src.slice(m.index, m.index + 60).split('\n')[0]}`)
    }
  }
  return { keys, dynamic }
}

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort()

describe('Translations', () => {
  const { keys, dynamic } = collectKeys()

  it('finds texts in the source', () => {
    expect(keys.size).toBeGreaterThan(300)
  })

  it('has a German translation for every text', () => {
    const missing = [...keys].filter(([k]) => !(k in de)).map(([k, where]) => `${where}  ${k}`)
    expect(missing).toEqual([])
  })

  it('contains no unused German entries', () => {
    expect(Object.keys(de).filter((k) => !keys.has(k))).toEqual([])
  })

  it('keeps the same placeholders in both languages', () => {
    const wrong = Object.entries(de).filter(([en, tr]) => placeholders(en).join() !== placeholders(tr).join())
    expect(wrong).toEqual([])
  })

  it('calls t() with a variable only for known tables (marked with tk)', () => {
    // allowed: t(variable) where the value comes from a tk('…') table
    const allowed = /t\((method|stage|SECTION_LABEL\[|TERMINAL_THEME_LABEL\[|SESSION_COLOR_LABEL\[|ITEMS\[|item\.(label|hint)|section\.label|group\.label|navPage\.label|SETTINGS_PAGES\.)/
    expect(dynamic.filter((d) => !allowed.test(d))).toEqual([])
  })
})

describe('t()', () => {
  afterEach(() => setLocale('en'))

  it('translates and fills placeholders', () => {
    setLocale('de')
    expect(t('Connecting to {target} …', { target: 'web-01' })).toBe('Verbindung zu web-01 wird hergestellt …')
    setLocale('en')
    expect(t('Connecting to {target} …', { target: 'web-01' })).toBe('Connecting to web-01 …')
  })

  it('falls back to English for unknown texts', () => {
    setLocale('de')
    expect(t('not translated {x}', { x: 1 })).toBe('not translated 1')
  })

  it('resolves the system language', () => {
    expect(resolveLocale('system', 'de-AT')).toBe('de')
    expect(resolveLocale('system', 'en-GB')).toBe('en')
    expect(resolveLocale('system', 'fr-FR')).toBe('en')
    expect(resolveLocale('de', 'en-US')).toBe('de')
  })
})
