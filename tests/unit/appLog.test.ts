import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  consoleErrorLevel,
  errorFields,
  exportLogFileName,
  failedRequest,
  knownValuesOfTree,
  levelEnabled,
  LOG_MESSAGE_MAX,
  makeEntry,
  REDACTED,
  redactLogText,
  Redactor,
  REMOVED,
  serializeEntry,
  settingsSummary,
  type LogEntry
} from '@shared/appLog'
import { SettingsObjectSchema, SessionConfigSchema, DEFAULT_SETTINGS, type TreeNode } from '@shared/types'
import { AppLog, KEPT_FILES, LOG_FILE, logger, MAX_FILE_BYTES } from '../../src/main/log/AppLog'
import { PowerLog } from '../../src/main/log/PowerLog'
import { recordingLogger } from '../support/logger'

const NOW = new Date('2026-12-09T10:00:00.000Z')
const entry = (msg: string, data?: LogEntry['data']): LogEntry => makeEntry('info', 'ssh', msg, data, NOW)

describe('levelEnabled()', () => {
  it('writes entries up to the selected level', () => {
    expect(levelEnabled('info', 'error')).toBe(true)
    expect(levelEnabled('info', 'info')).toBe(true)
    expect(levelEnabled('info', 'debug')).toBe(false)
    expect(levelEnabled('debug', 'debug')).toBe(true)
    expect(levelEnabled('off', 'error')).toBe(false)
  })
})

describe('makeEntry()', () => {
  it('never writes fields that may hold secrets', () => {
    const e = makeEntry('info', 'ssh', 'Login', { password: 'hunter2', passphrase: 'x', token: '123456', sudoPassword: 'y', key: 'k', host: 'h' }, NOW)
    expect(e.data).toEqual({ password: REMOVED, passphrase: REMOVED, token: REMOVED, sudoPassword: REMOVED, key: REMOVED, host: 'h' })
    expect(serializeEntry(e)).not.toMatch(/hunter2|123456/)
  })

  it('keeps entries within the limits', () => {
    const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, i]))
    const e = makeEntry('debug', 'Not A Scope', 'x'.repeat(2000), { ...many }, NOW)
    expect(e.scope).toBe('app')
    expect(e.msg.length).toBe(LOG_MESSAGE_MAX)
    expect(Object.keys(e.data ?? {}).length).toBe(20)
    expect(makeEntry('info', 'a', 'm', { n: Number.NaN, 'bad key': 1 }, NOW).data).toEqual({ n: null })
  })

  it('writes one JSON object per line', () => {
    const line = serializeEntry(entry('Line\nbreak', { error: 'a\nb' }))
    expect(line.endsWith('\n')).toBe(true)
    expect(line.slice(0, -1)).not.toContain('\n')
    expect(JSON.parse(line)).toMatchObject({ t: NOW.toISOString(), level: 'info', scope: 'ssh', msg: 'Line\nbreak' })
  })
})

describe('errorFields()', () => {
  it('takes the message and system error code', () => {
    const err = Object.assign(new Error('connect ECONNREFUSED 192.0.2.10:22'), { code: 'ECONNREFUSED' })
    expect(errorFields(err)).toEqual({ error: 'connect ECONNREFUSED 192.0.2.10:22', code: 'ECONNREFUSED' })
    expect(errorFields('plain')).toEqual({ error: 'plain' })
    expect(errorFields(new Error('x'), true).stack).toContain('Error: x')
  })

  it('describes validation errors without the invalid values', () => {
    const r = z.object({ password: z.number() }).safeParse({ password: 'hunter2' })
    expect(r.success).toBe(false)
    const fields = errorFields(r.error)
    expect(fields.error).toContain('password invalid_type')
    expect(JSON.stringify(fields)).not.toContain('hunter2')
  })
})

describe('failedRequest()', () => {
  const texts = { cancelled: 'Cancelled', notConnected: 'Not connected.' }

  it('logs only real failures as warnings', () => {
    expect(failedRequest('ssh:connect', 'Cancelled', texts).level).toBe('info')
    expect(failedRequest('sftp:home', 'Not connected.', texts).level).toBe('debug')
    expect(failedRequest('actions:run', 'Not connected.', texts).level).toBe('warn')
    expect(failedRequest('sftp:list', 'Permission denied', texts)).toEqual({ level: 'warn', msg: 'A request failed' })
  })
})

describe('consoleErrorLevel()', () => {
  it('treats failed clipboard polling as debug information', () => {
    expect(consoleErrorLevel('Clipboard monitoring error: NotAllowedError: Document is not focused.')).toBe('debug')
    expect(consoleErrorLevel('Uncaught TypeError: x')).toBe('error')
  })
})

describe('PowerLog', () => {
  it('logs each event once with the open connections and the time away', () => {
    let now = 1_000_000
    const rec = recordingLogger()
    const power = new PowerLog(rec.log, () => ({ sshCount: 2, rdpCount: 1 }), () => now)
    power.record('lock-screen')
    now += 60_000
    power.record('unlock-screen')
    now += 300
    power.record('unlock-screen') // Windows reports events more than once
    now += 5_000
    power.record('suspend')
    now += 7_000
    power.record('resume')
    expect(rec.entries.map((e) => [e.level, e.msg, e.data])).toEqual([
      ['info', 'The screen was locked', { sshCount: 2, rdpCount: 1 }],
      ['info', 'The screen was unlocked', { sshCount: 2, rdpCount: 1, durationMs: 60_000 }],
      ['info', 'The system is going to sleep', { sshCount: 2, rdpCount: 1 }],
      ['info', 'The system resumed', { sshCount: 2, rdpCount: 1, durationMs: 7_000 }]
    ])
  })
})

describe('Redactor', () => {
  const known = [
    { category: 'host' as const, value: 'db-prod.example.com' },
    { category: 'host' as const, value: 'jumpbox' },
    { category: 'user' as const, value: 'alice' },
    { category: 'session' as const, value: 'Payroll database' },
    { category: 'path' as const, value: '/home/alice' }
  ]

  it('replaces private fields by stable placeholders', () => {
    const r = new Redactor(known)
    const a = r.redactEntry(entry('Connection status', { connId: 'c-1', status: 'ready', host: 'db-prod.example.com', port: 22 }))
    const b = r.redactEntry(entry('Connection status', { host: 'DB-PROD.example.com', user: 'alice', session: 'Payroll database' }))
    const c = r.redactEntry(entry('Connection status', { host: 'other.example.org' }))
    expect(a.data).toEqual({ connId: 'c-1', status: 'ready', host: '<host-1>', port: 22 })
    expect(b.data).toEqual({ host: '<host-1>', user: '<user-1>', session: '<session-1>' })
    expect(c.data).toEqual({ host: '<host-2>' })
  })

  it('keeps the fixed message text when a folder or session has the name of a word in it', () => {
    const r = new Redactor([{ category: 'name', value: 'Windows' }])
    const e = r.redactEntry(entry('Windows action ended', { error: 'Windows failed' }))
    expect(e).toMatchObject({ msg: 'Windows action ended', data: { error: '<name-1> failed' } })
  })

  it('keeps the technical fields of connection entries and replaces addresses', () => {
    const r = new Redactor([])
    const data = { reason: 'error', code: 'ECONNRESET', durationMs: 5, idleMs: 4, bytesIn: 3, bytesOut: 2, sshCount: 1, rdpCount: 1, kex: 'curve25519-sha256', cipher: 'aes128-gcm', methods: 'publickey+password' }
    expect(r.redactEntry(entry('x', { ...data, address: '192.0.2.10' })).data).toEqual({ ...data, address: '<ip-1>' })
  })

  it('redacts unknown fields and odd values of technical fields', () => {
    const r = new Redactor([])
    const e = r.redactEntry(entry('x', { somethingNew: 'value', count: 3, status: 'ready with /home/bob/file', retry: true, other: 5 }))
    expect(e.data).toEqual({ somethingNew: REDACTED, count: 3, status: 'ready with <path-1>', retry: true, other: REDACTED })
  })

  it('cleans free text of known values and of anything that looks private', () => {
    const r = new Redactor(known)
    const text = [
      'getaddrinfo ENOTFOUND db-prod.example.com',
      'connect ECONNREFUSED 192.0.2.10:22 and [2001:db8::1]:22',
      'alice@jumpbox denied, bob@198.51.100.7 too, mail carol@example.org',
      "ENOENT: no such file or directory, open '/home/alice/.ssh/id_ed25519'",
      'C:\\Users\\alice\\keys\\id_rsa and \\\\fileserver\\share\\sessions.json',
      'https://intranet.example.net/path?q=1',
      'Host key SHA256:nThbg6kXUpJWGl7E1IGOCspRomTxdCARLviKw6E5SY8 for unknown.example.com',
      'MD5 aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
      'Session Payroll database closed',
      'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'
    ].join('\n')
    const out = r.scrubText(text)
    for (const secret of [
      'db-prod',
      '192.0.2.10',
      '2001:db8',
      'alice',
      'jumpbox',
      'bob',
      '198.51.100.7',
      'carol',
      'example',
      'id_ed25519',
      'Users',
      'fileserver',
      'intranet',
      'nThbg6kX',
      'aa:bb:cc',
      'Payroll',
      'AAAAC3Nza'
    ]) {
      expect(out).not.toContain(secret)
    }
    expect(out).toContain('getaddrinfo ENOTFOUND <host-1>')
    expect(out).toContain('connect ECONNREFUSED <ip-')
    expect(out).toContain('<user-1>@<host-2>')
    expect(out).toContain('Session <session-1> closed')
  })

  it('keeps ordinary text, times and versions readable', () => {
    const r = new Redactor([{ category: 'user', value: 'pi' }])
    const text = 'Timed out after 10:19:01 (attempt 1/3); see settings.json, e.g. version 1.2.0; and/or N/A; pipe'
    expect(r.scrubText(text)).toBe(text)
  })

  it('keeps code names in stack traces but removes paths', () => {
    const r = new Redactor([])
    const out = r.scrubText('TypeError: x\n    at Object.keys (/home/bob/linterm/out/main/index.js:12:3)', true)
    expect(out).toContain('at Object.keys (<path-1>)')
    expect(out).not.toContain('bob')
  })

  it('leaves out lines that are not valid entries', () => {
    const r = new Redactor([])
    const good = serializeEntry(entry('Connected', { host: 'a.example.com' }))
    const res = redactLogText(`${good}not json\n{"t":"x","level":"fatal","scope":"a","msg":"m"}\n\n${good}`, r)
    expect(res.dropped).toBe(2)
    expect(res.lines).toHaveLength(2)
    expect(JSON.parse(res.lines[0]!)).toMatchObject({ msg: 'Connected', data: { host: '<host-1>' } })
  })
})

describe('knownValuesOfTree()', () => {
  it('collects names, hosts, users and paths of all sessions', () => {
    const config = SessionConfigSchema.parse({ protocol: 'ssh', host: '192.0.2.5', port: 22, auth: 'key', username: 'demo', keyPath: '/keys/demo' })
    const tree: TreeNode[] = [{ id: 'f', kind: 'folder', name: 'Customers', children: [{ id: 's', kind: 'session', name: 'Web', config }] }]
    const values = knownValuesOfTree(tree).map((v) => `${v.category}:${v.value}`)
    expect(values).toEqual(expect.arrayContaining(['name:Customers', 'session:Web', 'host:192.0.2.5', 'user:demo', 'path:/keys/demo']))
  })
})

describe('settingsSummary()', () => {
  it('includes switches, numbers and choices, but no free text', () => {
    const settings = { ...DEFAULT_SETTINGS, credentials: [{ id: 'p1', name: 'Admin', username: 'alice', domain: 'CORP' }], sshCredential: 'p1', sessionLogDir: '/home/alice/logs', fontFamily: 'Secret Font' }
    const summary = settingsSummary(settings, SettingsObjectSchema.shape)
    expect(summary).toMatchObject({ theme: 'system', appLogLevel: 'info', fontSize: DEFAULT_SETTINGS.fontSize, sessionLog: false })
    expect(JSON.stringify(summary)).not.toMatch(/alice|CORP|p1|Secret Font/)
    expect(summary).not.toHaveProperty('agentKeys')
  })
})

describe('exportLogFileName()', () => {
  it('names the file with date and time', () => {
    expect(exportLogFileName(new Date(2026, 11, 9, 8, 5))).toBe('linterm-logs-redacted-2026-12-09-0805.log')
  })
})

describe('AppLog', () => {
  const dirs: string[] = []
  const tempDir = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'linterm-applog-'))
    dirs.push(d)
    return d
  }
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  it('keeps entries from before the start and writes those the level allows', () => {
    const dir = tempDir()
    const log = new AppLog()
    const l = logger('app', log)
    l.debug('early debug')
    l.info('early info')
    log.init(dir, 'info')
    l.warn('later warn')
    l.debug('later debug')
    log.close()
    const lines = readFileSync(join(dir, LOG_FILE), 'utf8').trim().split('\n').map((x) => JSON.parse(x) as LogEntry)
    expect(lines.map((e) => e.msg)).toEqual(['early info', 'later warn'])
  })

  it('writes nothing when turned off', () => {
    const dir = tempDir()
    const log = new AppLog()
    log.init(dir, 'off')
    logger('app', log).error('x')
    expect(readdirSync(dir)).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('creates the file only readable by the user', () => {
    const dir = join(tempDir(), 'logs')
    const log = new AppLog()
    log.init(dir, 'info')
    logger('app', log).info('x')
    log.close()
    expect(statSync(join(dir, LOG_FILE)).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it('continues in a new file at the size limit and keeps a fixed number of old files', () => {
    const dir = tempDir()
    const log = new AppLog()
    log.init(dir, 'info')
    const l = logger('app', log)
    const big = 'x'.repeat(3000)
    const perFile = Math.floor(MAX_FILE_BYTES / 3100)
    for (let i = 0; i < perFile * (KEPT_FILES + 3); i++) l.info('Entry', { error: big, count: i })
    log.close()
    const names = readdirSync(dir).sort()
    expect(names).toEqual(['linterm.1.log', 'linterm.2.log', 'linterm.3.log', 'linterm.4.log', 'linterm.log'])
    for (const n of names) expect(statSync(join(dir, n)).size).toBeLessThanOrEqual(MAX_FILE_BYTES)
    // Oldest first, without gaps
    const counts = log
      .readAll()
      .trim()
      .split('\n')
      .map((x) => (JSON.parse(x) as LogEntry).data?.count as number)
    expect(counts.length).toBeGreaterThan(perFile * KEPT_FILES)
    expect(counts.every((c, i) => i === 0 || c === counts[i - 1]! + 1)).toBe(true)
    expect(counts.at(-1)).toBe(perFile * (KEPT_FILES + 3) - 1)
  })
})
