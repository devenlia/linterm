import { describe, expect, it } from 'vitest'
import { BUNDLED_FONT, cleanFontFamily, fontChoices, terminalFontStack, WheelZoom, zoomFontSize } from '@shared/fonts'
import { SettingsSchema } from '@shared/types'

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

describe('terminal zoom', () => {
  it('changes the font size in steps within the allowed range and resets it', () => {
    expect(zoomFontSize(14, 1)).toBe(15)
    expect(zoomFontSize(14, -1)).toBe(13)
    expect(zoomFontSize(32, 1)).toBe(32)
    expect(zoomFontSize(8, -1)).toBe(8)
    expect(zoomFontSize(20, 0)).toBe(14)
  })

  it('adds up small touchpad movements to one step per direction', () => {
    const zoom = new WheelZoom(50)
    expect([zoom.step(-20), zoom.step(-20), zoom.step(-20)]).toEqual([0, 0, 1])
    expect(zoom.step(-100)).toBe(1)
    // A change of direction starts counting again
    expect([zoom.step(-30), zoom.step(30), zoom.step(30)]).toEqual([0, 0, -1])
  })
})

describe('appearance settings', () => {
  it('older settings files get the defaults for the new options', () => {
    const s = SettingsSchema.parse({ fontFamily: 'Example Mono', fontSize: 16 })
    expect(s).toMatchObject({ fontFamily: 'Example Mono', fontSize: 16, lineHeight: 1, letterSpacing: 0, minimumContrastRatio: 1, uiScale: 100 })
  })

  it('values out of range fall back to the defaults', () => {
    const s = SettingsSchema.parse({ lineHeight: 5, letterSpacing: 99, minimumContrastRatio: 0, uiScale: 1000, terminalTheme: 'unknown' })
    expect(s).toMatchObject({ lineHeight: 1, letterSpacing: 0, minimumContrastRatio: 1, uiScale: 100, terminalTheme: 'auto' })
  })
})
