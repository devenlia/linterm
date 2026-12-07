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

export const FONT_SIZE_MIN = 8
export const FONT_SIZE_MAX = 32
export const FONT_SIZE_DEFAULT = 14

/** Terminal font size after zooming in (+1) or out (-1), within the allowed range; 0 resets it. */
export function zoomFontSize(size: number, step: -1 | 0 | 1): number {
  if (step === 0) return FONT_SIZE_DEFAULT
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(size) + step))
}

/**
 * Turns Ctrl+mouse wheel movement into zoom steps. Touchpads send many small deltas,
 * so the movement is added up until it reaches one step.
 */
export class WheelZoom {
  private total = 0
  constructor(private readonly threshold = 50) {}

  /** Returns the zoom step for this wheel event: 1 (in), -1 (out) or 0 (not yet). */
  step(deltaY: number): -1 | 0 | 1 {
    if (Math.sign(deltaY) !== Math.sign(this.total)) this.total = 0
    this.total += deltaY
    if (Math.abs(this.total) < this.threshold) return 0
    const step = this.total < 0 ? 1 : -1
    this.total = 0
    return step
  }
}

/** Line heights offered for the terminal (multiples of the font size). */
export const LINE_HEIGHTS = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2] as const
/** Letter spacing for the terminal in pixels. */
export const LETTER_SPACING_MIN = -2
export const LETTER_SPACING_MAX = 10
/** Scale of the user interface in percent. */
export const UI_SCALES = [80, 90, 100, 110, 125, 150] as const
/** Minimum contrast ratios between text and background in the terminal; 1 turns the adjustment off. */
export const MIN_CONTRAST_RATIOS = [1, 3, 4.5, 7] as const
