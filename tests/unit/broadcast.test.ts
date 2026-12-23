import { describe, expect, it } from 'vitest'
import { isTerminalReport } from '@shared/broadcast'

describe('isTerminalReport', () => {
  it('recognizes automatic answers of the terminal', () => {
    const reports = [
      '\x1b[12;40R', // cursor position
      '\x1b[?1;2c', // device attributes
      '\x1b[>0;276;0c',
      '\x1b[0n',
      '\x1b[?2004;1$y', // mode
      '\x1b[I', // focus
      '\x1b[O',
      '\x1b[<0;10;5M', // mouse
      '\x1b[M !!',
      '\x1b]11;rgb:0e0e/1212/1616\x1b\\', // color
      '\x1bP1$r0m\x1b\\',
      '\x1b[12;40R\x1b[?1;2c'
    ]
    for (const r of reports) expect(isTerminalReport(r), JSON.stringify(r)).toBe(true)
  })

  it('leaves input of the user alone', () => {
    const input = ['a', 'ls -la\r', '\r', '\x03', '\x1b', '\x1b[A', '\x1bOA', '\x1bOR', '\x1b[3~', '\x1b[1;5C', '\x1b[Z', '\x1bb', '\x1b[200~text\x1b[201~', 'ü', '\x1b[Mx']
    for (const i of input) expect(isTerminalReport(i), JSON.stringify(i)).toBe(false)
  })

  it('checks long unfinished sequences quickly', () => {
    const start = performance.now()
    expect(isTerminalReport('\x1bP' + '\x07\x1bP'.repeat(50_000))).toBe(false)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('does not take text between two answers for an answer', () => {
    expect(isTerminalReport('\x1b]11;a\x07ls\r\x1b]11;b\x07')).toBe(false)
  })
})
