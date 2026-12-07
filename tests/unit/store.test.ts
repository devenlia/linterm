import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { JsonFile } from '../../src/main/store/JsonFile'
import { Secrets, type Encryptor } from '../../src/main/store/Secrets'
import { fingerprint, keyType, KnownHosts } from '../../src/main/ssh/KnownHosts'
import { describeError, shellQuote } from '../../src/main/ssh/SshManager'
import { DEFAULT_SETTINGS, defaultUsernameFor, SessionConfigSchema, SessionsFileSchema, SettingsSchema } from '@shared/types'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'linterm-test-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const Schema = z.object({ n: z.number() })

describe('JsonFile', () => {
  it('liefert Standardwert, wenn keine Datei existiert', async () => {
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    expect(await f.load()).toEqual({ n: 0 })
  })

  it('speichert und lädt', async () => {
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    await f.save({ n: 1 })
    await f.save({ n: 2 })
    expect(await f.load()).toEqual({ n: 2 })
    // Backup enthält die vorige Version
    expect(JSON.parse(await fs.readFile(join(dir, 'a.json.bak'), 'utf8'))).toEqual({ n: 1 })
    // keine temporären Dateien übrig
    expect((await fs.readdir(dir)).sort()).toEqual(['a.json', 'a.json.bak'])
  })

  it('verwendet bei kaputter Datei das Backup', async () => {
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    await f.save({ n: 1 })
    await f.save({ n: 2 })
    await fs.writeFile(join(dir, 'a.json'), '{ kaputt')
    expect(await f.load()).toEqual({ n: 1 })
    const files = await fs.readdir(dir)
    expect(files.some((x) => x.startsWith('a.json.corrupt-'))).toBe(true)
  })

  it('verwendet bei ungültigem Inhalt den Standardwert, wenn kein Backup existiert', async () => {
    await fs.writeFile(join(dir, 'a.json'), JSON.stringify({ n: 'text' }))
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    expect(await f.load()).toEqual({ n: 0 })
  })

  it('schreibt parallele Saves nacheinander', async () => {
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    await Promise.all(Array.from({ length: 20 }, (_, i) => f.save({ n: i })))
    expect(await f.load()).toEqual({ n: 19 })
  })

  it('lehnt ungültige Daten beim Speichern ab, ohne die Warteschlange zu blockieren', async () => {
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    await expect(f.save({ n: 'x' } as never)).rejects.toThrow()
    await f.save({ n: 5 })
    expect(await f.load()).toEqual({ n: 5 })
  })
})

const fakeEnc = (available = true): Encryptor => ({
  available: () => available,
  backend: () => 'test',
  encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x55)),
  decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x55)).toString()
})

describe('Secrets', () => {
  it('speichert verschlüsselt und liest zurück', async () => {
    const path = join(dir, 'secrets.json')
    const s = new Secrets(path, fakeEnc())
    await s.set('id1', 'password', 'geheim')
    expect(await s.get('id1', 'password')).toBe('geheim')
    expect(await s.has('id1')).toEqual({ password: true, passphrase: false })
    const raw = await fs.readFile(path, 'utf8')
    expect(raw).not.toContain('geheim')
    // neue Instanz liest aus Datei
    expect(await new Secrets(path, fakeEnc()).get('id1', 'password')).toBe('geheim')
  })

  it('entfernt einzelne und alle Einträge', async () => {
    const s = new Secrets(join(dir, 'secrets.json'), fakeEnc())
    await s.set('id1', 'password', 'a')
    await s.set('id1', 'passphrase', 'b')
    await s.remove('id1', 'password')
    expect(await s.has('id1')).toEqual({ password: false, passphrase: true })
    await s.remove('id1')
    expect(await s.has('id1')).toEqual({ password: false, passphrase: false })
  })

  it('räumt verwaiste Einträge auf', async () => {
    const s = new Secrets(join(dir, 'secrets.json'), fakeEnc())
    await s.set('keep', 'password', 'a')
    await s.set('drop', 'password', 'b')
    await s.prune(new Set(['keep']))
    expect((await s.has('drop')).password).toBe(false)
    expect((await s.has('keep')).password).toBe(true)
  })

  it('verweigert Speichern ohne Schlüsselbund', async () => {
    const s = new Secrets(join(dir, 'secrets.json'), fakeEnc(false))
    await expect(s.set('id', 'password', 'x')).rejects.toThrow()
    expect(await s.get('id', 'password')).toBeUndefined()
  })
})

describe('KnownHosts', () => {
  it('berechnet Fingerprint und Typ', () => {
    const type = Buffer.from('ssh-ed25519')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(type.length)
    const key = Buffer.concat([len, type, Buffer.alloc(36, 1)])
    expect(keyType(key)).toBe('ssh-ed25519')
    expect(fingerprint(key)).toMatch(/^SHA256:[A-Za-z0-9+/]+$/)
    expect(keyType(Buffer.from([0, 0]))).toBe('unbekannt')
    expect(keyType(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]))).toBe('unbekannt')
  })

  it('merkt sich vertrauenswürdige Hosts', async () => {
    const kh = new KnownHosts(join(dir, 'kh.json'))
    expect(await kh.get('Host', 22)).toBeUndefined()
    await kh.trust('Host', 22, 'ssh-ed25519', 'SHA256:x')
    expect((await new KnownHosts(join(dir, 'kh.json')).get('host', 22))?.fingerprint).toBe('SHA256:x')
    expect(await kh.get('host', 2222)).toBeUndefined()
  })
})

describe('SSH-Helfer', () => {
  it('quotet Pfade sicher', () => {
    expect(shellQuote('/var/www')).toBe(`'/var/www'`)
    expect(shellQuote(`it's`)).toBe(`'it'\\''s'`)
    expect(shellQuote('~/a b')).toBe(`~/'a b'`)
    expect(shellQuote('~')).toBe('~')
  })

  it('übersetzt Fehler verständlich', () => {
    expect(describeError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), 'h', 22)).toContain('refused')
    expect(describeError(Object.assign(new Error('x'), { level: 'client-authentication' }))).toContain('Login failed')
    expect(describeError(new Error('Timed out while waiting for handshake'), 'h')).toContain('Timed out')
  })
})

describe('Schemas', () => {
  it('ergänzt fehlende/ungültige Einstellungen mit Standardwerten', () => {
    const s = SettingsSchema.parse({ fontSize: 999, theme: 'dark', unbekannt: 1 })
    expect(s.theme).toBe('dark')
    expect(s.fontSize).toBe(DEFAULT_SETTINGS.fontSize)
  })

  it('validiert verschachtelte Session-Bäume', () => {
    const ok = SessionsFileSchema.safeParse({
      version: 1,
      tree: [
        {
          id: 'f',
          kind: 'folder',
          name: 'F',
          children: [
            { id: 's', kind: 'session', name: 'S', config: { host: 'h', port: 22, username: '', auth: 'agent' } }
          ]
        }
      ]
    })
    expect(ok.success).toBe(true)
    const bad = SessionsFileSchema.safeParse({
      version: 1,
      tree: [{ id: 's', kind: 'session', name: 'S', config: { host: '', port: 99999, username: '', auth: 'x' } }]
    })
    expect(bad.success).toBe(false)
  })

  it('loads RDP sessions without the server logon option with password login', () => {
    const rdp = { protocol: 'rdp', host: 'win.example.com', port: 3389, username: 'alice', auth: 'password' }
    expect(SessionConfigSchema.parse(rdp).rdpServerLogon).toBeUndefined()
    expect(SessionConfigSchema.parse({ ...rdp, rdpServerLogon: true }).rdpServerLogon).toBe(true)
    // An invalid value does not discard the session
    expect(SessionConfigSchema.parse({ ...rdp, rdpServerLogon: 'yes' }).rdpServerLogon).toBeUndefined()
  })

  it('keeps the old default username for RDP sessions until an own RDP default is set', () => {
    // Settings from before the separate RDP default: one name for all sessions
    const old = SettingsSchema.parse({ defaultUsername: 'alice' })
    expect(old.defaultUsername).toBe('alice')
    expect(old.rdpDefaultUsername).toBe('alice')
    // Once saved, an empty RDP default stays empty (the username is then requested when connecting)
    const saved = SettingsSchema.parse({ defaultUsername: 'alice', rdpDefaultUsername: '' })
    expect(saved.rdpDefaultUsername).toBe('')
    expect(SettingsSchema.parse({ defaultUsername: 'alice', rdpDefaultUsername: ' CORP\\bob ' }).rdpDefaultUsername).toBe('CORP\\bob')
    // Invalid values fall back to empty without discarding the other settings
    const bad = SettingsSchema.parse({ defaultUsername: 42, theme: 'dark' })
    expect(bad.rdpDefaultUsername).toBe('')
    expect(bad.theme).toBe('dark')
    expect(DEFAULT_SETTINGS.rdpDefaultUsername).toBe('')
  })

  it('picks the default username of the protocol', () => {
    const s = { defaultUsername: ' alice ', rdpDefaultUsername: 'CORP\\bob' }
    expect(defaultUsernameFor(s, 'ssh')).toBe('alice')
    expect(defaultUsernameFor(s, 'rdp')).toBe('CORP\\bob')
    expect(defaultUsernameFor({ defaultUsername: 'alice', rdpDefaultUsername: '' }, 'rdp')).toBe('')
  })
})
