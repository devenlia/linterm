import { mkdtempSync, promises as fs, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LOG_FILE_NAME,
  isValidLogFileName,
  logFilePath,
  MAX_LINE_LENGTH,
  numberedFileName,
  PlainTextConverter,
  sanitizeFileNamePart,
  sessionLogEnabled
} from '@shared/sessionLog'
import { DEFAULT_SETTINGS, SessionConfigSchema, SettingsSchema, type Settings } from '@shared/types'
import { openNewLogFile, SessionLogger } from '../../src/main/log/SessionLogger'

const at = new Date(2026, 11, 7, 9, 5, 3)
const vars = { session: 'Web 1', host: 'example.com', port: '22', user: 'alice' }

function convert(chunks: string[], timestamps = false): string {
  const c = new PlainTextConverter(timestamps)
  return chunks.map((s) => c.push(s, at)).join('') + c.flush(at)
}

describe('plain text conversion', () => {
  it('removes colors and keeps the text', () => {
    expect(convert(['\x1b[1;32mok\x1b[0m done\r\n'])).toBe('ok done\n')
  })

  it('handles escape sequences split across chunks', () => {
    expect(convert(['a\x1b', '[3', '1mb\x1b]0;ti', 'tle\x07c\r', '\n'])).toBe('abc\n')
  })

  it('removes window titles ended with ST and other string sequences', () => {
    expect(convert(['\x1b]2;user@host\x1b\\$ ls\r\n\x1bP+q544e\x1b\\x\n'])).toBe('$ ls\nx\n')
  })

  it('overwrites the line on carriage return like the screen does', () => {
    expect(convert(['progress 10%\rprogress 100%\r\n'])).toBe('progress 100%\n')
  })

  it('applies backspace and erase as in shell line editing', () => {
    // typed "lsx", erased "x" with backspace-space-backspace
    expect(convert(['$ lsx\b \b\r\n'])).toBe('$ ls\n')
    expect(convert(['$ abcdef\x1b[3D\x1b[K\r\n'])).toBe('$ abc\n')
    expect(convert(['$ abXc\x1b[2D\x1b[P\r\n'])).toBe('$ abc\n')
  })

  it('leaves out full-screen programs on the alternate screen', () => {
    expect(convert(['$ vim\r\n\x1b[?1049hHELLO\r\nscreen\x1b[?1049l$ exit\r\n'])).toBe('$ vim\n$ exit\n')
  })

  it('drops other control characters and keeps tabs', () => {
    expect(convert(['a\x07\tb\x00c\x1b(Bd\x1b=e\n'])).toBe('a\tbcde\n')
  })

  it('adds a time stamp of the start of each line', () => {
    expect(convert(['one\r\ntwo\n'], true)).toBe('[2026-12-07 09:05:03] one\n[2026-12-07 09:05:03] two\n')
  })

  it('splits very long lines instead of keeping them in memory', () => {
    const out = convert(['x'.repeat(MAX_LINE_LENGTH + 10)])
    expect(out.split('\n').map((l) => l.length)).toEqual([MAX_LINE_LENGTH, 10, 0])
  })

  it('writes the unfinished last line at the end', () => {
    expect(convert(['$ '])).toBe('$\n')
  })
})

describe('log file names', () => {
  it('fills in the placeholders', () => {
    expect(logFilePath(DEFAULT_LOG_FILE_NAME, vars, at)).toEqual(['Web 1_2026-12-07_09-05-03.log'])
    expect(logFilePath('{user}@{host}-{port}/{date}.txt', vars, at)).toEqual(['alice@example.com-22', '2026-12-07.txt'])
  })

  it('never lets values add folders or leave the log folder', () => {
    const evil = { ...vars, session: '../../etc/passwd', host: 'a\\b' }
    expect(logFilePath('{session}/{host}.log', evil, at)).toEqual(['.._.._etc_passwd', 'a_b.log'])
    expect(logFilePath('{session}', { ...vars, session: '..' }, at)).toEqual(['_'])
  })

  it('replaces characters that Windows does not allow and reserved names', () => {
    expect(sanitizeFileNamePart('a<b>c:d"e|f?g*h')).toBe('a_b_c_d_e_f_g_h')
    expect(sanitizeFileNamePart('CON')).toBe('_CON')
    expect(sanitizeFileNamePart('nul.log')).toBe('_nul.log')
    expect(sanitizeFileNamePart('name. ')).toBe('name')
    expect(sanitizeFileNamePart('a\u0001b')).toBe('a_b')
  })

  it('accepts only relative patterns on one line', () => {
    expect(isValidLogFileName(DEFAULT_LOG_FILE_NAME)).toBe(true)
    expect(isValidLogFileName('{session}/{date}.log')).toBe(true)
    for (const bad of ['', ' ', '/tmp/x.log', '\\\\server\\x', 'C:\\x.log', '../x.log', 'a/../x.log', 'a/', 'a\nb', 'x'.repeat(201)]) {
      expect(isValidLogFileName(bad), bad).toBe(false)
    }
    // invalid patterns fall back to the default
    expect(logFilePath('../x', vars, at)).toEqual(['Web 1_2026-12-07_09-05-03.log'])
  })

  it('numbers further files of a log before the extension', () => {
    expect(numberedFileName('a.log', 1)).toBe('a.log')
    expect(numberedFileName('a.log', 2)).toBe('a-2.log')
    expect(numberedFileName('a', 3)).toBe('a-3')
  })
})

describe('settings', () => {
  it('logs nothing by default and keeps older files loading', () => {
    expect(DEFAULT_SETTINGS.sessionLog).toBe(false)
    expect(DEFAULT_SETTINGS.sessionLogLocal).toBe(false)
    expect(DEFAULT_SETTINGS.sessionLogFileName).toBe(DEFAULT_LOG_FILE_NAME)
    expect(DEFAULT_SETTINGS.sessionLogFormat).toBe('text')
    const old = SettingsSchema.parse({ theme: 'dark' })
    expect(old.sessionLog).toBe(false)
    expect(old.sessionLogMaxSizeMb).toBe(100)
  })

  it('falls back to defaults for invalid values', () => {
    const s = SettingsSchema.parse({ sessionLog: true, sessionLogFileName: '/etc/x', sessionLogFormat: 'html', sessionLogMaxSizeMb: -1 })
    expect(s.sessionLog).toBe(true)
    expect(s.sessionLogFileName).toBe(DEFAULT_LOG_FILE_NAME)
    expect(s.sessionLogFormat).toBe('text')
    expect(s.sessionLogMaxSizeMb).toBe(100)
  })

  it('lets a session override the global setting', () => {
    const base = { host: 'example.com', port: 22, username: '', auth: 'password' }
    expect(SessionConfigSchema.parse(base).sessionLog).toBeUndefined()
    expect(SessionConfigSchema.parse({ ...base, sessionLog: 'off' }).sessionLog).toBe('off')
    expect(SessionConfigSchema.parse({ ...base, sessionLog: 'maybe' }).sessionLog).toBeUndefined()
    expect(sessionLogEnabled(undefined, true)).toBe(true)
    expect(sessionLogEnabled('default', false)).toBe(false)
    expect(sessionLogEnabled('on', false)).toBe(true)
    expect(sessionLogEnabled('off', true)).toBe(false)
  })
})

describe('SessionLogger', () => {
  const setup = (over: Partial<Settings> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'linterm-logs-'))
    const settings: Settings = { ...DEFAULT_SETTINGS, sessionLog: true, sessionLogDir: join(dir, 'logs'), ...over }
    const errors: string[] = []
    const logger = new SessionLogger({ getSettings: () => settings, defaultDir: join(dir, 'default'), onError: (_p, m) => errors.push(m) })
    return { dir, settings, logger, errors }
  }
  const files = async (dir: string): Promise<string[]> => (await fs.readdir(dir)).sort()

  it('writes plain text with a header and an end line to a private file', async () => {
    const { dir, logger, errors } = setup()
    logger.start('p1', { connId: 'c1', ...vars }, at)
    logger.write('p1', '\x1b[32m$ \x1b[0mecho hi\r\nhi\r\n$ ')
    await logger.stop('p1')
    const logs = join(dir, 'logs')
    expect(await files(logs)).toEqual(['Web 1_2026-12-07_09-05-03.log'])
    const text = await fs.readFile(join(logs, 'Web 1_2026-12-07_09-05-03.log'), 'utf8')
    const lines = text.split('\n')
    expect(lines[0]).toBe('=== LinTerm session log: Web 1 (alice@example.com:22), started at 2026-12-07 09:05:03 ===')
    expect(lines.slice(1, 4)).toEqual(['$ echo hi', 'hi', '$'])
    expect(lines[4]).toMatch(/^=== Session log ended at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d ===$/)
    expect(errors).toEqual([])
    if (process.platform !== 'win32') {
      expect((await fs.stat(join(logs, 'Web 1_2026-12-07_09-05-03.log'))).mode & 0o777).toBe(0o600)
      expect((await fs.stat(logs)).mode & 0o777).toBe(0o700)
    }
  })

  it('writes raw output unchanged', async () => {
    const { dir, logger } = setup({ sessionLogFormat: 'raw' })
    logger.start('p1', vars, at)
    logger.write('p1', '\x1b[31mred\x1b[0m\r\n')
    await logger.stop('p1')
    const [name] = await files(join(dir, 'logs'))
    expect(await fs.readFile(join(dir, 'logs', name!), 'utf8')).toBe('\x1b[31mred\x1b[0m\r\n')
  })

  it('does not overwrite existing files', async () => {
    const { dir, logger } = setup({ sessionLogFormat: 'raw' })
    await fs.mkdir(join(dir, 'logs'))
    writeFileSync(join(dir, 'logs', 'Web 1_2026-12-07_09-05-03.log'), 'old')
    logger.start('p1', vars, at)
    logger.start('p2', vars, at)
    logger.write('p1', 'one')
    logger.write('p2', 'two')
    await logger.stopAll()
    const logs = join(dir, 'logs')
    expect(await files(logs)).toEqual(['Web 1_2026-12-07_09-05-03-2.log', 'Web 1_2026-12-07_09-05-03-3.log', 'Web 1_2026-12-07_09-05-03.log'])
    expect(await fs.readFile(join(logs, 'Web 1_2026-12-07_09-05-03.log'), 'utf8')).toBe('old')
    const contents = await Promise.all(['-2', '-3'].map((n) => fs.readFile(join(logs, `Web 1_2026-12-07_09-05-03${n}.log`), 'utf8')))
    expect(contents.sort()).toEqual(['one', 'two'])
  })

  it('continues in a new file at the size limit', async () => {
    const { dir, logger } = setup({ sessionLogFormat: 'raw', sessionLogMaxSizeMb: 1 })
    logger.start('p1', vars, at)
    const chunk = 'x'.repeat(400 * 1024)
    for (let i = 0; i < 3; i++) logger.write('p1', chunk)
    await logger.stop('p1')
    const logs = join(dir, 'logs')
    const names = await files(logs)
    expect(names).toEqual(['Web 1_2026-12-07_09-05-03-2.log', 'Web 1_2026-12-07_09-05-03.log'])
    const sizes = await Promise.all(names.map(async (n) => (await fs.stat(join(logs, n))).size))
    expect(sizes).toEqual([400 * 1024, 800 * 1024])
  })

  it('ends the logs of a connection', async () => {
    const { logger } = setup()
    logger.start('p1', { connId: 'c1', ...vars }, at)
    logger.start('p2', { connId: 'c2', ...vars }, at)
    logger.stopConnection('c1')
    expect(logger.has('p1')).toBe(false)
    expect(logger.has('p2')).toBe(true)
    await logger.stopAll()
    expect(logger.active).toBe(false)
  })

  it('reports a folder that cannot be used', async () => {
    const { dir, logger, errors, settings } = setup()
    writeFileSync(join(dir, 'file'), '')
    settings.sessionLogDir = join(dir, 'file')
    logger.start('p1', vars, at)
    logger.write('p1', 'data')
    await expect.poll(() => errors.length).toBe(1)
    expect(errors[0]).toContain('could not be written')
    expect(logger.has('p1')).toBe(false)

    settings.sessionLogDir = 'relative/logs'
    logger.start('p2', vars, at)
    expect(errors[1]).toContain('is not an absolute path')
  })

  it('keeps every file inside the log folder', async () => {
    const { dir } = setup()
    await expect(openNewLogFile(join(dir, 'logs'), ['..', 'x.log'])).rejects.toThrow('outside')
  })
})
