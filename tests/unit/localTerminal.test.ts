/**
 * Local terminal on the computer that runs the tests: shell detection and real shells
 * started through node-pty. Runs on Linux, macOS and Windows and checks what each system offers.
 */
import { accessSync, constants, existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalTerminals } from '../../src/main/local/LocalTerminals'
import { detectShells } from '../../src/main/local/shells'

const platform = process.platform

describe('detectShells', () => {
  it.runIf(platform === 'win32')('offers Windows PowerShell and the Command Prompt on Windows', async () => {
    const shells = await detectShells()
    const ids = shells.map((s) => s.shell.id)
    expect(ids).toContain('powershell')
    expect(ids).toContain('cmd')
    for (const s of shells) expect(existsSync(s.command.file), s.command.file).toBe(true)
    // Only known IDs: never a path, so a settings file cannot name an arbitrary program
    for (const id of ids) expect(id).toMatch(/^(powershell|pwsh|cmd|wsl:[A-Za-z0-9][A-Za-z0-9._-]*)$/)
  })

  it.runIf(platform !== 'win32')('offers executable shells from /etc/shells on Linux and macOS', async () => {
    const shells = await detectShells()
    expect(shells.length).toBeGreaterThan(0)
    for (const s of shells) {
      expect(isAbsolute(s.shell.id)).toBe(true)
      expect(s.command.file).toBe(s.shell.id)
      expect(() => accessSync(s.command.file, constants.X_OK)).not.toThrow()
      // macOS starts login shells (as Terminal.app does), Linux does not
      expect(s.command.args).toEqual(platform === 'darwin' ? ['-l'] : [])
    }
    if (platform === 'darwin') expect(shells.map((s) => s.shell.id)).toContain('/bin/zsh')
  })
})

/** A command per shell whose output differs from the typed text, so the echo of the input does not count. */
function probe(id: string): { command: string; expected: RegExp } {
  if (id === 'cmd') return { command: 'set /a 6*7', expected: /(^|\D)42(\D|$)/m }
  if (id === 'powershell' || id === 'pwsh') return { command: '"lt-" + 6*7', expected: /lt-42/ }
  return { command: 'echo lt-$((6*7))', expected: /lt-42/ }
}

/** Shells that are started for real: those every runner of the platform has (fish, csh etc. use other syntax). */
const STARTED = new Set(['powershell', 'pwsh', 'cmd', '/bin/sh', '/bin/bash', '/usr/bin/bash', '/bin/zsh', '/usr/bin/zsh'])

describe('LocalTerminals with real shells', () => {
  let local: LocalTerminals | null = null
  afterEach(() => {
    local?.closeAll()
    local = null
  })

  async function run(shellId: string): Promise<void> {
    let out = ''
    let exited = false
    local = new LocalTerminals({ data: (_p, d) => (out += d), exit: () => (exited = true) })
    const r = await local.spawn('p1', 100, 30, shellId)
    expect(r).toEqual({ ok: true, value: undefined })
    const until = async (cond: () => boolean, what: string): Promise<void> => {
      const end = Date.now() + 30_000
      while (!cond()) {
        if (Date.now() > end) throw new Error(`${what} timed out. Output: ${JSON.stringify(out.slice(-2000))}`)
        await new Promise((res) => setTimeout(res, 50))
      }
    }
    // Wait for the first output (prompt) so the shell is ready for input
    await until(() => out.length > 0, 'Shell start')
    const { command, expected } = probe(shellId === '' ? (platform === 'win32' ? 'powershell' : '/bin/sh') : shellId)
    local.write('p1', command + '\r')
    await until(() => expected.test(out), 'Command')
    local.write('p1', 'exit\r')
    await until(() => exited, 'Exit')
    expect(local.has('p1')).toBe(false)
  }

  it('runs the default shell of the user', async () => {
    await run('')
  }, 60_000)

  it('runs each detected standard shell', async () => {
    const ids = (await detectShells()).map((s) => s.shell.id).filter((id) => STARTED.has(id))
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) await run(id)
  }, 180_000)
})
