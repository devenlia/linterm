import { describe, expect, it } from 'vitest'
import { BUNDLED_FONT, cleanFontFamily, fontChoices, terminalFontStack } from '@shared/fonts'

describe('fontChoices', () => {
  const installed = [
    { family: 'Liberation Mono', mono: true },
    { family: 'Noto Sans', mono: false },
    { family: 'DejaVu Sans Mono', mono: true },
    { family: 'jetbrains mono', mono: true },
    { family: 'Noto Color Emoji', mono: false },
    { family: '.SF NS Mono', mono: true },
    { family: 'Liberation Mono', mono: true },
    { family: '  ', mono: false }
  ]

  it('lists the bundled font first, then monospace and other fonts, sorted and without duplicates', () => {
    const c = fontChoices(installed, BUNDLED_FONT)
    expect(c.bundled).toEqual([BUNDLED_FONT])
    expect(c.mono).toEqual(['DejaVu Sans Mono', 'Liberation Mono'])
    expect(c.other).toEqual(['Noto Sans'])
    expect(c.current).toBe(BUNDLED_FONT)
  })

  it('finds a saved font regardless of case and uses the installed spelling', () => {
    expect(fontChoices(installed, 'liberation MONO ').current).toBe('Liberation Mono')
  })

  it('keeps a saved font that is not installed as a custom font', () => {
    expect(fontChoices(installed, 'Fira Code').current).toBeNull()
    expect(fontChoices([], 'Fira Code').current).toBeNull()
  })

  it('offers the bundled font when no fonts can be listed', () => {
    expect(fontChoices([], BUNDLED_FONT)).toEqual({ bundled: [BUNDLED_FONT], mono: [], other: [], current: BUNDLED_FONT })
  })
})

describe('terminal font names', () => {
  it('removes characters that would break the CSS font list', () => {
    expect(cleanFontFamily('Fira "Code"; }')).toBe('Fira Code')
    expect(cleanFontFamily('  ')).toBe(BUNDLED_FONT)
    expect(terminalFontStack('Fira Code')).toBe(`"Fira Code", "${BUNDLED_FONT}", "DejaVu Sans Mono", monospace`)
  })
})
