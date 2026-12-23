/** Height of the header of a tab after connecting, in pixels: symbol, name and address of the session, and shortcuts */
export const HEADER_HEIGHT = 140

/** Lines of the terminal that must stay free for output below the header */
const MIN_ROWS_BELOW = 8

/** Number of blank lines that make room for the header, or 0 when the terminal is too small for it */
export function headerRows(cellHeight: number, rows: number): number {
  if (!(cellHeight > 0)) return 0
  const needed = Math.ceil(HEADER_HEIGHT / cellHeight)
  return rows >= needed + MIN_ROWS_BELOW ? needed : 0
}

/**
 * Whether erasing a part of the screen (control sequence "erase in display") also erases the header.
 * Lines are counted from the start of the buffer; `top` is the first line of the screen.
 */
export function erasesHeader(mode: number, header: { line: number; rows: number }, screen: { top: number; cursor: number }): boolean {
  const last = header.line + header.rows - 1
  switch (mode) {
    case 0:
      return last >= screen.cursor
    case 1:
      return last >= screen.top && header.line <= screen.cursor
    case 2:
      return last >= screen.top
    case 3:
      return header.line < screen.top
    default:
      return false
  }
}
