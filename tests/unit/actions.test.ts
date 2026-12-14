import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ActionsFileSchema,
  baseName,
  cleanupCommand,
  envFile,
  interpreterOf,
  launcherScript,
  MarkerFilter,
  runCommand,
  systemUpdatesTemplate,
  uploadCommand,
  validateAction,
  WORKDIR_COMMAND,
  WORKDIR_PATTERN
} from '@shared/actions'

describe('Aktionen: Bausteine', () => {
  it('liest den Interpreter aus der Shebang-Zeile', () => {
    expect(interpreterOf('#!/usr/bin/env bash\necho hi')).toEqual(['/usr/bin/env', 'bash'])
    expect(interpreterOf('#!/bin/sh -e\n')).toEqual(['/bin/sh', '-e'])
    expect(interpreterOf('\uFEFF#!/bin/bash\n')).toEqual(['/bin/bash'])
    expect(interpreterOf('echo ohne shebang')).toEqual(['sh'])
    expect(interpreterOf('#!\n')).toEqual(['sh'])
  })

  it('Dateinamen ohne Ordner (Linux und Windows)', () => {
    expect(baseName('/home/x/bootstrap-salt.sh')).toBe('bootstrap-salt.sh')
    expect(baseName('C:\\Users\\x\\minion.conf')).toBe('minion.conf')
  })

  it('prüft Namen, Dateien und Parameter', () => {
    const base = { name: 'A', script: 'echo', files: [] as string[], params: [] as { name: string; label: string; default: string }[] }
    expect(validateAction(base)).toBeNull()
    expect(validateAction({ ...base, name: ' ' })).toMatch(/name/)
    expect(validateAction({ ...base, script: '  ' })).toMatch(/empty/)
    expect(validateAction({ ...base, files: ['/a/mit leerzeichen.sh'] })).toMatch(/not possible/)
    expect(validateAction({ ...base, files: ['/a/.versteckt'] })).toMatch(/not possible/)
    expect(validateAction({ ...base, files: ['/a/x.sh', '/b/x.sh'] })).toMatch(/Two files/)
    expect(validateAction({ ...base, params: [{ name: '1X', label: '', default: '' }] })).toMatch(/invalid/)
    expect(validateAction({ ...base, params: [{ name: 'LINTERM_HOST', label: '', default: '' }] })).toMatch(/reserved/)
    expect(validateAction({ ...base, params: [{ name: 'A', label: '', default: '' }, { name: 'A', label: '', default: '' }] })).toMatch(/twice/)
    expect(validateAction(systemUpdatesTemplate('x'))).toBeNull()
  })

  it('the system updates template is valid sh syntax', () => {
    const dir = mkdtempSync(join(tmpdir(), 'linterm-tpl-'))
    try {
      const file = join(dir, 'script.sh')
      writeFileSync(file, systemUpdatesTemplate('x').script)
      expect(() => execFileSync('sh', ['-n', file])).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Befehlszeilen enthalten nie Zeichen, die eine Login-Shell anders verstehen könnte', () => {
    const dir = '/tmp/linterm-action.AbC123'
    const cmds = [WORKDIR_COMMAND, uploadCommand(dir, 'bootstrap-salt.sh'), cleanupCommand(dir), runCommand(dir, null), runCommand(dir, '[[linterm-sudo:abc]]')]
    for (const c of cmds) {
      expect(c.startsWith("sh -c '")).toBe(true)
      expect(c.endsWith("'")).toBe(true)
      const inner = c.slice(7, -1)
      expect(inner).not.toMatch(/['\\\n\r]/)
    }
  })

  it('lehnt unsichere Ordner, Dateinamen und Markierungen ab', () => {
    expect(() => uploadCommand('/tmp/x; rm -rf /', 'a')).toThrow()
    expect(() => uploadCommand('/tmp/linterm-action.abc', '../etc/passwd')).toThrow()
    expect(() => uploadCommand('/tmp/linterm-action.abc', 'a b')).toThrow()
    expect(() => runCommand('/tmp/linterm-action.abc', 'a"b')).toThrow()
    expect(WORKDIR_PATTERN.test('/tmp/linterm-action.Xy12')).toBe(true)
    expect(WORKDIR_PATTERN.test('/tmp/my dir/linterm-action.Xy12')).toBe(false)
  })

  it('Aktionsdatei: kaputte Felder fallen auf Standardwerte zurück', () => {
    const parsed = ActionsFileSchema.parse({ version: 1, actions: [{ id: 'a', name: 'A', script: 'x', files: 'kaputt', sudo: 'ja' }] })
    expect(parsed.actions[0]).toMatchObject({ files: [], params: [], sudo: false, description: '' })
  })
})

describe('Aktionen: Variablen und Starter (echte sh)', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('Werte mit Sonderzeichen kommen unverändert im Skript an', () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-env-'))
    const tricky = `a'b"c$HOME\\n\`id\` ü 🚀\nzweite Zeile $(echo x)`
    writeFileSync(join(dir, 'env'), envFile({ WERT: tricky, LEER: '' }))
    const out = execFileSync('sh', ['-c', '. ./env; printf "%s|%s" "$WERT" "$LEER"'], { cwd: dir }).toString()
    expect(out).toBe(`${tricky}|`)
    // für Bash genauso
    expect(execFileSync('bash', ['-c', '. ./env; printf "%s" "$WERT"'], { cwd: dir }).toString()).toBe(tricky)
  })

  it('lehnt ungültige Variablennamen ab', () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-env-'))
    expect(() => envFile({ 'A B': 'x' })).toThrow()
  })

  it('Starter: liest Variablen, nutzt den Interpreter, gibt den Exit-Code weiter und räumt auf', () => {
    dir = mkdtempSync(join(tmpdir(), 'linterm-launch-'))
    const work = join(dir, 'linterm-action.test')
    execFileSync('mkdir', [work])
    writeFileSync(join(work, '.linterm-env'), envFile({ GRUSS: 'hallo welt' }))
    writeFileSync(join(work, '.linterm-run'), 'echo "$GRUSS aus $(basename "$PWD")"; exit 7\n')
    writeFileSync(join(work, '.linterm-launch'), launcherScript(['bash'], '[[gestartet]]'))
    let out: string
    let code = 0
    try {
      out = execFileSync('sh', [join(work, '.linterm-launch')], { cwd: dir }).toString()
    } catch (err) {
      const e = err as { status: number; stdout: Buffer }
      code = e.status
      out = e.stdout.toString()
    }
    expect(code).toBe(7)
    expect(out).toBe('[[gestartet]]hallo welt aus linterm-action.test\n')
    expect(() => execFileSync('test', ['-e', work])).toThrow() // Ordner ist weg
  })
})

describe('MarkerFilter', () => {
  it('entfernt Markierungen, auch wenn sie auf mehrere Pakete verteilt sind', () => {
    vi.useFakeTimers()
    try {
      const out: string[] = []
      const hits: string[] = []
      const f = new MarkerFilter({ '[[sudo:1]]': () => hits.push('sudo'), '[[ok:1]]': () => hits.push('ok') }, (t) => out.push(t))
      f.push('Hallo [[su')
      expect(out.join('')).toBe('Hallo ')
      f.push('do:1]]Passwort?')
      expect(hits).toEqual(['sudo'])
      f.push('[[ok:1]]Los gehts\r\n[')
      expect(hits).toEqual(['sudo', 'ok'])
      expect(out.join('')).toBe('Hallo Passwort?Los gehts\r\n')
      // Zurückgehaltenes „[“ erscheint nach kurzer Zeit
      vi.advanceTimersByTime(100)
      expect(out.join('')).toBe('Hallo Passwort?Los gehts\r\n[')
      f.push('[[ok:1')
      f.flush()
      expect(out.join('')).toBe('Hallo Passwort?Los gehts\r\n[[[ok:1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('erkennt Markierungen in der richtigen Reihenfolge innerhalb eines Pakets', () => {
    const hits: string[] = []
    const out: string[] = []
    const f = new MarkerFilter({ B: () => hits.push('B'), A: () => hits.push('A') }, (t) => out.push(t), 0)
    f.push('xAyBzA')
    f.flush()
    expect(hits).toEqual(['A', 'B', 'A'])
    expect(out.join('')).toBe('xyz')
  })
})
