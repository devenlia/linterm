import { describe, expect, it } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { labelUnixShells, parseEtcShells, parseWslList, wslShellId } from '@shared/shells'
import { SettingsSchema } from '@shared/types'
import { LocalTerminals } from '../../src/main/local/LocalTerminals'

describe('parseEtcShells', () => {
  it('keeps interactive shells and drops comments, blank lines, duplicates and login blockers', () => {
    const text = [
      '# /etc/shells: valid login shells',
      '/bin/sh',
      '/bin/bash',
      '/usr/bin/bash',
      '/bin/rbash',
      '',
      '   /usr/bin/zsh   # with a comment',
      '/usr/sbin/nologin',
      '/bin/false',
      '/usr/bin/git-shell',
      '/bin/bash',
      'relative/fish',
      '/path with/space'
    ].join('\r\n')
    expect(parseEtcShells(text)).toEqual(['/bin/sh', '/bin/bash', '/usr/bin/bash', '/usr/bin/zsh'])
  })

  it('returns nothing for an empty file', () => {
    expect(parseEtcShells('')).toEqual([])
  })
})

describe('parseWslList', () => {
  const utf16 = (text: string): Uint8Array => new Uint8Array(Buffer.from('\uFEFF' + text, 'utf16le'))

  it('decodes the UTF-16 output of wsl.exe', () => {
    expect(parseWslList(utf16('Ubuntu-24.04\r\nDebian\r\n'))).toEqual(['Ubuntu-24.04', 'Debian'])
  })

  it('accepts UTF-8 output (WSL_UTF8=1)', () => {
    expect(parseWslList(new Uint8Array(Buffer.from('Ubuntu\nkali-linux\n', 'utf8')))).toEqual(['Ubuntu', 'kali-linux'])
  })

  it('drops Docker Desktop distributions, duplicates and names that are not valid distributions', () => {
    const out = parseWslList(utf16('Ubuntu\r\ndocker-desktop\r\ndocker-desktop-data\r\nUbuntu\r\nbad name\r\n--help\r\nx;rm -rf\r\n'))
    expect(out).toEqual(['Ubuntu'])
  })

  it('returns nothing when no distribution is installed', () => {
    expect(parseWslList(new Uint8Array())).toEqual([])
  })
})

describe('labelUnixShells', () => {
  it('uses the file name and adds the path only where names clash', () => {
    expect(labelUnixShells(['/bin/bash', '/usr/bin/zsh', '/opt/homebrew/bin/bash'])).toEqual([
      { id: '/bin/bash', label: 'bash (/bin/bash)' },
      { id: '/usr/bin/zsh', label: 'zsh' },
      { id: '/opt/homebrew/bin/bash', label: 'bash (/opt/homebrew/bin/bash)' }
    ])
  })
})

describe('localShell setting', () => {
  it('defaults to the system shell for existing settings files', () => {
    expect(SettingsSchema.parse({ fontSize: 14 }).localShell).toBe('')
  })

  it('keeps a selected shell and falls back to the default for invalid values', () => {
    expect(SettingsSchema.parse({ localShell: wslShellId('Ubuntu') }).localShell).toBe('wsl:Ubuntu')
    expect(SettingsSchema.parse({ localShell: 42 }).localShell).toBe('')
    expect(SettingsSchema.parse({ localShell: 'x'.repeat(1000) }).localShell).toBe('')
  })
})

describe('LocalTerminals.spawn', () => {
  it('refuses shells that were not detected on this computer', async () => {
    const local = new LocalTerminals({ data: () => undefined, exit: () => undefined })
    const r = await local.spawn('pane-1', 80, 24, join(tmpdir(), 'not-a-detected-shell'))
    expect(r.ok).toBe(false)
    expect(local.has('pane-1')).toBe(false)
  })
})
