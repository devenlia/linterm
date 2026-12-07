import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { editorCommand, editorScript, isValidEditorCommand, remotePathWord, SYSTEM_EDITOR } from '@shared/editor'
import { DEFAULT_SETTINGS, SettingsSchema } from '@shared/types'
import { TerminalEditor, type TerminalEditorDeps } from '../../src/main/ssh/TerminalEditor'
import type { ExecInTerminalOptions } from '../../src/main/ssh/SshManager'
import type { Result } from '@shared/types'

const posix = process.platform !== 'win32'
/** Login shells that are installed here (the command line must mean the same in all of them) */
const shells = ['sh', 'dash', 'bash', 'zsh', 'fish', 'tcsh'].filter((s) => ['/bin', '/usr/bin'].some((d) => existsSync(join(d, s))))

/** Untrusted names a server could send */
const NAMES = [
  'plain.txt',
  'with space.conf',
  "it's.txt",
  'back\\slash\\',
  'dollar$(touch PWNED)`touch PWNED2`$HOME.txt',
  'quote"double".txt',
  'new\nline.txt',
  'ümläut €.txt',
  '-R',
  '+!touch PWNED3',
  '; touch PWNED4 #',
  "a\\'b"
]

describe('terminal editor: command line', () => {
  const dir = posix ? mkdtempSync(join(tmpdir(), 'linterm-editor-')) : ''
  // Fake editor: writes its arguments, one per line, NUL separated
  const fake = join(dir, 'fake-editor')
  const out = join(dir, 'args')
  if (posix) {
    writeFileSync(fake, `#!/bin/sh\nfor a in "$@"; do printf '%s\\0' "$a"; done > ${JSON.stringify(out)}\n`)
    chmodSync(fake, 0o755)
  }
  afterAll(() => {
    if (posix) rmSync(dir, { recursive: true, force: true })
  })

  it.runIf(posix).each(shells)('passes every file name unchanged as one argument (login shell %s)', (shell) => {
    for (const name of NAMES) {
      const path = `${dir}/${name}`
      rmSync(out, { force: true })
      execFileSync(shell, ['-c', editorCommand(fake, path, null)], { cwd: dir, env: { ...process.env, HOME: dir } })
      expect(execFileSync('cat', [out]).toString()).toBe(path + '\0')
    }
    for (const marker of ['PWNED', 'PWNED2', 'PWNED3', 'PWNED4']) expect(existsSync(join(dir, marker))).toBe(false)
  })

  it.runIf(posix)('expands ~ to the home folder and keeps relative names away from options', () => {
    const run = (path: string): string => {
      rmSync(out, { force: true })
      execFileSync('sh', ['-c', editorCommand(fake, path, null)], { cwd: dir, env: { ...process.env, HOME: '/home/demo' } })
      return execFileSync('cat', [out]).toString()
    }
    expect(run('~')).toBe('/home/demo\0')
    expect(run("~/it's here")).toBe("/home/demo/it's here\0")
    expect(run('-R')).toBe('./-R\0')
  })

  it.runIf(posix)('uses $VISUAL, then $EDITOR, then vi as the default editor of the host', () => {
    const run = (env: Record<string, string>): string => {
      rmSync(out, { force: true })
      const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'VISUAL' && k !== 'EDITOR'))
      execFileSync('sh', ['-c', editorCommand(SYSTEM_EDITOR, '/etc/hosts', null)], { env: { ...base, ...env } })
      return execFileSync('cat', [out]).toString()
    }
    expect(run({ EDITOR: fake })).toBe('/etc/hosts\0')
    expect(run({ VISUAL: fake, EDITOR: 'false' })).toBe('/etc/hosts\0')
  })

  it('sends only characters that every login shell reads the same way', () => {
    for (const name of NAMES) {
      for (const marker of [null, '[[linterm-sudo:abc]]']) {
        const c = editorCommand('vim -R', `/srv/${name}`, marker)
        expect(c.startsWith("sh -c '")).toBe(true)
        expect(c.slice(7, -1)).not.toMatch(/['\\\n\r!]/)
      }
    }
  })

  it('runs the editor through sudo with the marker as prompt, unless already root', () => {
    expect(editorScript('nano', '/etc/hosts', null)).toBe("exec nano '/etc/hosts'")
    expect(editorScript('nano', '/etc/hosts', '[[m:1]]')).toBe(
      `if [ "$(id -u)" = 0 ]; then exec nano '/etc/hosts'; else exec sudo -p "[[m:1]]" -- nano '/etc/hosts'; fi`
    )
    expect(() => editorScript('nano', '/etc/hosts', '"; rm -rf /')).toThrow()
  })

  it('rejects empty and multi-line editor commands and invalid paths', () => {
    expect(isValidEditorCommand('vim -R')).toBe(true)
    expect(isValidEditorCommand('  ')).toBe(false)
    expect(isValidEditorCommand('vim\nrm -rf ~')).toBe(false)
    expect(() => editorScript('vim\nx', '/a', null)).toThrow()
    expect(() => editorScript('vim', '', null)).toThrow()
    expect(() => editorScript('vim', '/a\0b', null)).toThrow()
    expect(remotePathWord('/a b')).toBe("'/a b'")
  })
})

describe('terminal editor: settings', () => {
  it('opens files in nano by default and for older settings files', () => {
    expect(DEFAULT_SETTINGS.sftpFileAction).toBe('editor')
    expect(DEFAULT_SETTINGS.terminalEditor).toBe('nano')
    const old = SettingsSchema.parse({ theme: 'dark' })
    expect(old.sftpFileAction).toBe('editor')
    expect(old.terminalEditor).toBe('nano')
  })

  it('keeps valid values and falls back for invalid ones', () => {
    expect(SettingsSchema.parse({ sftpFileAction: 'download', terminalEditor: ' vim -R ' })).toMatchObject({ sftpFileAction: 'download', terminalEditor: 'vim -R' })
    expect(SettingsSchema.parse({ sftpFileAction: 'run', terminalEditor: 'vim\nx' })).toMatchObject({ sftpFileAction: 'editor', terminalEditor: 'nano' })
    expect(SettingsSchema.parse({ terminalEditor: '' }).terminalEditor).toBe('nano')
    expect(SettingsSchema.parse({ terminalEditor: 'x'.repeat(201) }).terminalEditor).toBe('nano')
  })
})

describe('terminal editor: sudo password', () => {
  function setup(password: string | undefined) {
    let opts: ExecInTerminalOptions | null = null
    let command = ''
    const written: string[] = []
    const shown: string[] = []
    const deps: TerminalEditorDeps = {
      ssh: {
        execInTerminal: async (_c, _p, _cols, _rows, cmd, o): Promise<Result> => {
          command = cmd
          opts = o
          return { ok: true, value: undefined }
        },
        write: (_p, data) => written.push(data)
      },
      editor: () => 'nano',
      sudoPassword: () => password,
      onExit: vi.fn()
    }
    const editor = new TerminalEditor(deps)
    const marker = (): string => {
      // The marker is the prompt passed to sudo inside the hex encoded script
      const hex = /s=([0-9a-f]+)/.exec(command)![1]!
      const script = Buffer.from(hex, 'hex').toString('utf8')
      return /sudo -p "([^"]+)"/.exec(script)![1]!
    }
    const push = (data: string): void => opts!.intercept!(data, (text) => shown.push(text))
    return { editor, written, shown, marker, push, deps, opts: () => opts }
  }

  it('answers the first prompt with the password of the sudo mode without showing it', async () => {
    const s = setup('s3cret')
    expect((await s.editor.open({ connId: 'c', paneId: 'p', path: '/etc/hosts', sudo: true, cols: 80, rows: 24 })).ok).toBe(true)
    s.push(`${s.marker()}`)
    expect(s.written).toEqual(['s3cret\n'])
    s.push(`Sorry, try again.\r\n${s.marker()}`)
    // A second prompt is shown so that the user can type the password
    expect(s.written).toEqual(['s3cret\n'])
    expect(s.shown.join('')).toContain('Sorry, try again.')
    expect(s.shown.join('')).toContain('[sudo] password:')
    expect(s.shown.join('')).not.toContain('linterm-sudo')
    expect(s.shown.join('')).not.toContain('s3cret')
  })

  it('refuses sudo when sudo mode is not active', async () => {
    const s = setup(undefined)
    const r = await s.editor.open({ connId: 'c', paneId: 'p', path: '/etc/hosts', sudo: true, cols: 80, rows: 24 })
    expect(r.ok).toBe(false)
    expect(s.opts()).toBeNull()
  })

  it('reports the exit code', async () => {
    const s = setup(undefined)
    await s.editor.open({ connId: 'c', paneId: 'p', path: '/etc/hosts', sudo: false, cols: 80, rows: 24 })
    s.opts()!.onExit!(127)
    expect(s.deps.onExit).toHaveBeenCalledWith('p', 127, undefined)
  })
})
