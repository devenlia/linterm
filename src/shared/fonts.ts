/** Terminal font that ships with LinTerm, used when no other font is set or the set font is missing. */
export const BUNDLED_FONT = 'JetBrains Mono'

/** Fonts that are always available because the app bundles them. */
export const BUNDLED_FONTS: readonly string[] = [BUNDLED_FONT]

/** An installed font family; `mono` when all characters have the same width. */
export interface InstalledFont {
  family: string
  mono: boolean
}

export interface FontChoices {
  /** Fonts included with LinTerm */
  bundled: string[]
  /** Installed monospace fonts, sorted, without the bundled ones */
  mono: string[]
  /** Installed proportional fonts, sorted */
  other: string[]
  /**
   * The saved font as it appears in the lists (the list spelling wins over the saved one),
   * or null when it is not one of them and is shown as a custom font.
   */
  current: string | null
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

/** Family names that are not usable as a terminal font (emoji and symbol fonts, hidden system fonts). */
function usable(family: string): boolean {
  return family.trim() !== '' && !family.startsWith('.') && !/emoji/i.test(family)
}

/** Groups installed fonts for the font selection: bundled first, then monospace, then all others. */
export function fontChoices(installed: readonly InstalledFont[], saved: string): FontChoices {
  const seen = new Set(BUNDLED_FONTS.map((f) => f.toLowerCase()))
  const mono: string[] = []
  const other: string[] = []
  for (const font of installed) {
    const family = font.family.trim()
    const key = family.toLowerCase()
    if (!usable(family) || seen.has(key)) continue
    seen.add(key)
    ;(font.mono ? mono : other).push(family)
  }
  mono.sort(collator.compare)
  other.sort(collator.compare)
  const bundled = [...BUNDLED_FONTS]
  const wanted = saved.trim().toLowerCase()
  const current = [...bundled, ...mono, ...other].find((f) => f.toLowerCase() === wanted) ?? null
  return { bundled, mono, other, current }
}

/** Removes characters that would break the CSS font list; an empty name becomes the bundled font. */
export function cleanFontFamily(family: string): string {
  return family.replace(/["\\;{}]/g, '').trim() || BUNDLED_FONT
}

/** CSS font-family list for the terminal: the selected font with monospace fallbacks. */
export function terminalFontStack(family: string): string {
  return `"${cleanFontFamily(family)}", "${BUNDLED_FONT}", "DejaVu Sans Mono", monospace`
}
