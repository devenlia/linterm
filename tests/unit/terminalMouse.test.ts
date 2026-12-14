import { describe, expect, it } from 'vitest'
import { MOUSE_LEFT, MOUSE_MIDDLE, MOUSE_RIGHT, terminalMouseAction } from '../../src/shared/terminalMouse'

describe('terminalMouseAction', () => {
  const plain = { programUsesMouse: false, middleClickPaste: true }
  const mouseApp = { programUsesMouse: true, middleClickPaste: true }

  it('leaves the left button to the terminal or the program', () => {
    expect(terminalMouseAction(MOUSE_LEFT, plain)).toBe('terminal')
    expect(terminalMouseAction(MOUSE_LEFT, mouseApp)).toBe('program')
  })

  it('pastes with the middle button even while a program uses the mouse', () => {
    expect(terminalMouseAction(MOUSE_MIDDLE, plain)).toBe('paste')
    expect(terminalMouseAction(MOUSE_MIDDLE, mouseApp)).toBe('paste')
  })

  it('passes the middle button on when middle click paste is off', () => {
    expect(terminalMouseAction(MOUSE_MIDDLE, { ...plain, middleClickPaste: false })).toBe('terminal')
    expect(terminalMouseAction(MOUSE_MIDDLE, { ...mouseApp, middleClickPaste: false })).toBe('program')
  })

  it('never reports the right button to a program', () => {
    expect(terminalMouseAction(MOUSE_RIGHT, plain)).toBe('menu')
    expect(terminalMouseAction(MOUSE_RIGHT, mouseApp)).toBe('menu')
  })
})
