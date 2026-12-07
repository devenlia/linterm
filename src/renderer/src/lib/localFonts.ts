import type { InstalledFont } from '@shared/fonts'

/** Local Font Access API (Chromium); not part of the TypeScript DOM types yet. */
interface LocalFontData {
  family: string
}
type QueryLocalFonts = () => Promise<LocalFontData[]>

let canvas: CanvasRenderingContext2D | null = null

/**
 * True when the font gives narrow and wide characters the same width.
 * Each width is measured twice, once with a serif and once with a monospace fallback: if the two differ,
 * the characters are not in the font itself and the result says nothing about it.
 */
function isMonospace(family: string): boolean {
  canvas ??= document.createElement('canvas').getContext('2d')
  if (!canvas) return false
  const ctx = canvas
  const width = (text: string, fallback: string): number => {
    ctx.font = `32px "${family.replace(/["\\]/g, '')}", ${fallback}`
    return ctx.measureText(text).width
  }
  const narrow = width('iiiiiiiiii', 'serif')
  const wide = width('WWWWWWWWWW', 'serif')
  if (narrow !== width('iiiiiiiiii', 'monospace') || wide !== width('WWWWWWWWWW', 'monospace')) return false
  return Math.abs(narrow - wide) < 0.5
}

/**
 * Font families installed on this computer. Empty when the system does not offer the list;
 * the font can then still be entered by name.
 */
export async function installedFonts(): Promise<InstalledFont[]> {
  const query = (globalThis as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts
  if (!query) return []
  const families = new Set((await query()).map((f) => f.family))
  return [...families].map((family) => ({ family, mono: isMonospace(family) }))
}
