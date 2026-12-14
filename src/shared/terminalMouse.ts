/** Mouse buttons as reported in MouseEvent.button */
export const MOUSE_LEFT = 0
export const MOUSE_MIDDLE = 1
export const MOUSE_RIGHT = 2

/**
 * Who handles a mouse button pressed over a terminal:
 * - 'paste': LinTerm pastes; the program in the terminal does not see the click
 * - 'menu': LinTerm shows its context menu (or pastes, depending on the setting);
 *   the program does not see the click
 * - 'program': the program receives the click (mouse reporting, e.g. vim with mouse=a, tmux, htop)
 * - 'terminal': the terminal handles it itself, e.g. to select text
 */
export type TerminalMouseAction = 'paste' | 'menu' | 'program' | 'terminal'

export interface TerminalMouseContext {
  /** The program has turned on mouse reporting */
  programUsesMouse: boolean
  /** Setting "Middle click pastes" */
  middleClickPaste: boolean
}

/**
 * Decides who handles a mouse button. The right button always belongs to LinTerm, because
 * programs such as vim would otherwise change their selection while the context menu opens.
 * The middle button pastes the local selection when the setting is on, also while a program
 * uses the mouse: a program on a remote host cannot read the local clipboard. The left button
 * is left to xterm.js, which already lets Shift (macOS: Option) select text in programs that
 * use the mouse.
 */
export function terminalMouseAction(button: number, ctx: TerminalMouseContext): TerminalMouseAction {
  if (button === MOUSE_RIGHT) return 'menu'
  if (button === MOUSE_MIDDLE && ctx.middleClickPaste) return 'paste'
  return ctx.programUsesMouse ? 'program' : 'terminal'
}
