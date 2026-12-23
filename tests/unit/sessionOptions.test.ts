import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@shared/i18n'
import { displayOptions, filesOptions, notesOptions, sessionLogOptions, terminalOptions, tokenOptions, type SessionOptionValues } from '@shared/sessionOptions'

const base: SessionOptionValues = {
  startDir: '',
  startCommand: '',
  keepaliveSec: '30',
  sessionLog: 'default',
  rdpResolution: 'dynamic',
  rdpClipboard: true,
  rdpToken: 'default',
  rdpTokenOwnFormat: false,
  notes: ''
}

describe('Session option groups', () => {
  afterEach(() => setLocale('en'))

  it('treats a new session as not customized', () => {
    expect(terminalOptions(base)).toEqual({ customized: false, summary: 'Default' })
    expect(sessionLogOptions(base, true)).toEqual({ customized: false, summary: 'As in the settings: log' })
    expect(displayOptions(base)).toEqual({ customized: false, summary: 'Fit to tab · Clipboard shared' })
    expect(tokenOptions(base, false)).toEqual({ customized: false, summary: 'As in the settings: do not ask' })
    expect(notesOptions(base)).toEqual({ customized: false, summary: 'None' })
  })

  it('names the terminal options that are set', () => {
    expect(terminalOptions({ ...base, startCommand: 'tmux', keepaliveSec: '0' })).toEqual({ customized: true, summary: 'Start command, Keepalive' })
    expect(terminalOptions({ ...base, startDir: '  ' }).customized).toBe(false)
  })

  it('leaves out the start command, which SFTP sessions do not run', () => {
    expect(filesOptions({ ...base, startCommand: 'tmux' })).toEqual({ customized: false, summary: 'Default' })
    expect(filesOptions({ ...base, startCommand: 'tmux', startDir: '/srv' })).toEqual({ customized: true, summary: 'Start directory' })
  })

  it('marks values that override the settings', () => {
    expect(sessionLogOptions({ ...base, sessionLog: 'off' }, true)).toEqual({ customized: true, summary: 'Do not log' })
    expect(tokenOptions({ ...base, rdpToken: 'on' }, false)).toEqual({ customized: true, summary: 'Ask for a token' })
    expect(tokenOptions({ ...base, rdpTokenOwnFormat: true }, true)).toEqual({ customized: true, summary: 'As in the settings: ask for a token · Own format' })
  })

  it('summarizes the display of RDP sessions', () => {
    expect(displayOptions({ ...base, rdpResolution: '1920x1080', rdpClipboard: false })).toEqual({ customized: true, summary: '1920 × 1080 · Clipboard not shared' })
    expect(displayOptions({ ...base, rdpResolution: 'fullscreen' }).customized).toBe(false)
  })

  it('shows the first line of the notes, shortened', () => {
    expect(notesOptions({ ...base, notes: 'Backup host\r\nsecond line' }).summary).toBe('Backup host')
    const long = notesOptions({ ...base, notes: 'x'.repeat(100) }).summary
    expect(long).toHaveLength(60)
    expect(long.endsWith('…')).toBe(true)
  })

  it('translates the summaries', () => {
    setLocale('de')
    expect(terminalOptions(base).summary).toBe('Standard')
    expect(displayOptions(base).summary).toBe('An Tab anpassen · Zwischenablage geteilt')
  })
})
