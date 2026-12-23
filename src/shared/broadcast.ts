/**
 * Input for several terminals at once. xterm.js reports typed text and the automatic answers of the
 * terminal to programs (cursor position, colors, focus, mouse) through the same event. The answers
 * belong only to the terminal that was asked: in other terminals they would appear as typed text.
 */

// The text of an answer cannot contain its end (BEL, ESC), so there is only one way to match and no backtracking
// eslint-disable-next-line no-control-regex -- terminal reports are control sequences
const REPORT = /^(?:\x1b\[(?:\??\d+(?:;\d+)*R|[?>=][\d;]*c|\??\d*n|\??[\d;]+\$y|[IO]|<[\d;]+[Mm]|M[\s\S]{3}|[\d;]+t|\?[\d;]*u)|\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\))+$/

/** Whether the data is an automatic answer of the terminal and not input by the user */
export function isTerminalReport(data: string): boolean {
  return REPORT.test(data)
}
