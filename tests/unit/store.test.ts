import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { JsonFile } from '../../src/main/store/JsonFile'
import { Secrets, type Encryptor } from '../../src/main/store/Secrets'
import { autoUnlock, TEST_MASTER_PASSWORD } from '../support/vault'
import { fingerprint, keyType, KnownHosts, verifyHostKey, type PresentedKey } from '../../src/main/ssh/KnownHosts'
import { describeError, shellQuote } from '../../src/main/ssh/SshManager'
import { StartCommandTrust } from '../../src/main/store/StartCommandTrust'
import { credentialLabel, DEFAULT_SETTINGS, defaultUsernameFor, resolveLogin, SessionConfigSchema, SessionsFileSchema, SettingsSchema } from '@shared/types'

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

  it('waits until the file can be replaced when another program has it open', async () => {
    const f = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    await f.save({ n: 1 })
    const inUse = (code: string): Error => Object.assign(new Error('operation not permitted'), { code })
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(inUse('EPERM')).mockRejectedValueOnce(inUse('EBUSY'))
    try {
      await f.save({ n: 2 })
      expect(rename).toHaveBeenCalledTimes(3)
      // Other errors are reported right away
      rename.mockClear()
      rename.mockRejectedValueOnce(inUse('ENOSPC'))
      await expect(f.save({ n: 3 })).rejects.toThrow()
      expect(rename).toHaveBeenCalledTimes(1)
    } finally {
      rename.mockRestore()
    }
    expect(await f.load()).toEqual({ n: 2 })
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

  it('reports writes that are still running and waits for them before quitting', async () => {
    const a = new JsonFile(join(dir, 'a.json'), Schema, () => ({ n: 0 }))
    const b = new JsonFile(join(dir, 'b.json'), Schema, () => ({ n: 0 }))
    expect(JsonFile.writing()).toBe(false)
    void a.save({ n: 1 })
    void a.save({ n: 2 })
    b.save({ n: 'x' } as never).catch(() => undefined) // a failed write must not keep the app from quitting
    expect(JsonFile.writing()).toBe(true)
    await JsonFile.whenIdle()
    expect(JsonFile.writing()).toBe(false)
    expect(JSON.parse(await fs.readFile(join(dir, 'a.json'), 'utf8'))).toEqual({ n: 2 })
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
  const pathOf = (): string => join(dir, 'secrets.json')
  const readFile = async (): Promise<string> => fs.readFile(pathOf(), 'utf8')

  it('saves encrypted with the master password and reads back', async () => {
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(), opts)
    expect((await s.status()).state).toBe('off')
    await s.set('id1', 'password', 'geheim')
    expect(opts.requests).toEqual([{ mode: 'setup', migrate: 0 }])
    expect(await s.get('id1', 'password')).toBe('geheim')
    expect(await s.has('id1')).toEqual({ password: true, passphrase: false })
    expect(await readFile()).not.toContain('geheim')
    expect(JSON.parse(await readFile())).toMatchObject({ version: 2, vault: { os: true, kdf: { name: 'scrypt' } } })
    // A new instance (next app start) asks to unlock once
    const next = autoUnlock()
    const s2 = new Secrets(pathOf(), fakeEnc(), next)
    expect((await s2.status()).state).toBe('locked')
    expect(await s2.get('id1', 'password')).toBe('geheim')
    expect(await s2.get('id1', 'password')).toBe('geheim')
    expect(next.requests).toEqual([{ mode: 'unlock', retry: false }])
  })

  it('does not ask for the master password when nothing is saved', async () => {
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(), opts)
    expect(await s.get('missing', 'password')).toBeUndefined()
    expect(opts.requests).toEqual([])
  })

  it('neither saves nor uses passwords while an administrator turned saving off, but keeps them', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'password', 'geheim')
    let allowed = false
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(), { ...opts, allowed: () => allowed })
    expect(s.info().available).toBe(false)
    expect(await s.get('id', 'password')).toBeUndefined()
    await expect(s.set('id', 'password', 'neu')).rejects.toThrow('turned off by your administrator')
    expect(opts.requests).toEqual([])
    allowed = true
    expect(s.info().available).toBe(true)
    expect(await s.get('id', 'password')).toBe('geheim')
  })

  it('tells whether a value is saved without asking for the master password', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'sudo', 'x')
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(), opts)
    expect(await s.isSaved('id', 'sudo')).toBe(true)
    expect(await s.isSaved('id', 'password')).toBe(false)
    expect(opts.requests).toEqual([])
  })

  it('removes single and all entries', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await s.set('id1', 'password', 'a')
    await s.set('id1', 'passphrase', 'b')
    await s.remove('id1', 'password')
    expect(await s.has('id1')).toEqual({ password: false, passphrase: true })
    await s.remove('id1')
    expect(await s.has('id1')).toEqual({ password: false, passphrase: false })
  })

  it('removes entries of deleted sessions', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await s.set('keep', 'password', 'a')
    await s.set('drop', 'password', 'b')
    await s.prune(new Set(['keep']))
    expect((await s.has('drop')).password).toBe(false)
    expect((await s.has('keep')).password).toBe(true)
  })

  it('keeps passwords of shared session files that are not loaded yet, and removes them with the file', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await s.set('shared:team:s1', 'password', 'a')
    await s.set('shared:old:s1', 'password', 'b')
    await s.set('shared:team2:s1', 'password', 'c')
    await s.prune(new Set(), ['shared:team:', 'shared:team2:'])
    expect((await s.has('shared:team:s1')).password).toBe(true)
    expect((await s.has('shared:old:s1')).password).toBe(false)
    await s.removeByPrefix('shared:team:')
    expect((await s.has('shared:team:s1')).password).toBe(false)
    expect((await s.has('shared:team2:s1')).password).toBe(true)
  })

  it('removes saved values of secret action parameters that no longer exist', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await s.set('action:a1:TOKEN', 'password', 'a')
    await s.set('action:a1:OLD', 'password', 'b')
    await s.set('session-1', 'password', 'c')
    await s.pruneByPrefix('action:', new Set(['action:a1:TOKEN']))
    expect((await s.has('action:a1:TOKEN')).password).toBe(true)
    expect((await s.has('action:a1:OLD')).password).toBe(false)
    expect((await s.has('session-1')).password).toBe(true)
  })

  it('saves with the master password alone when no keyring is available', async () => {
    const s = new Secrets(pathOf(), fakeEnc(false), autoUnlock())
    await s.set('id', 'password', 'x')
    expect(JSON.parse(await readFile()).vault.os).toBe(false)
    expect(await new Secrets(pathOf(), fakeEnc(false), autoUnlock()).get('id', 'password')).toBe('x')
  })

  it('does not save when the master password setup is cancelled', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock(() => ({ action: 'cancel' })))
    await expect(s.set('id', 'password', 'x')).rejects.toThrow()
    expect(await s.has('id')).toEqual({ password: false, passphrase: false })
    expect((await s.status()).state).toBe('off')
  })

  it('rejects master passwords that are too short', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock(() => ({ action: 'submit', password: 'short' })))
    await expect(s.set('id', 'password', 'x')).rejects.toThrow()
    await expect(s.setup('short')).rejects.toThrow()
    expect((await s.status()).state).toBe('off')
  })

  it('keeps the entry when unlocking is cancelled', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'password', 'x')
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock(() => ({ action: 'cancel' })))
    expect(await s.get('id', 'password')).toBeUndefined()
    expect((await s.has('id')).password).toBe(true)
  })

  it('asks again after an incorrect master password and gives up after several attempts', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'password', 'x')
    let n = 0
    const opts = autoUnlock(() => ({ action: 'submit', password: ++n < 3 ? 'incorrect-password' : TEST_MASTER_PASSWORD }))
    expect(await new Secrets(pathOf(), fakeEnc(), opts).get('id', 'password')).toBe('x')
    expect(opts.requests.map((r) => r.mode === 'unlock' && r.retry)).toEqual([false, true, true])

    const wrong = autoUnlock(() => ({ action: 'submit', password: 'incorrect-password' }))
    const s = new Secrets(pathOf(), fakeEnc(), wrong)
    expect(await s.get('id', 'password')).toBeUndefined()
    expect(wrong.requests).toHaveLength(5)
    expect((await s.has('id')).password).toBe(true)
  })

  it('asks at the start only if saved passwords are locked', async () => {
    const empty = autoUnlock()
    await new Secrets(pathOf(), fakeEnc(), empty).unlockAtStart()
    expect(empty.requests).toEqual([])

    const first = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await first.set('id', 'password', 'x')

    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(), opts)
    await s.unlockAtStart()
    expect((await s.status()).state).toBe('unlocked')
    expect(await s.get('id', 'password')).toBe('x')
    await s.unlockAtStart()
    expect(opts.requests).toEqual([{ mode: 'unlock', retry: false, atStart: true }])

    // The keyring is not available: reported when a password is needed, not at every start
    const unreadable = autoUnlock()
    await new Secrets(pathOf(), fakeEnc(false), unreadable).unlockAtStart()
    expect(unreadable.requests).toEqual([])

    // A master password without saved passwords
    await first.remove('id')
    const nothing = autoUnlock()
    await new Secrets(pathOf(), fakeEnc(), nothing).unlockAtStart()
    expect(nothing.requests).toEqual([])
  })

  it('asks again when a password is needed after the prompt at the start was dismissed', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'password', 'x')
    const opts = autoUnlock((r) => (r.mode === 'unlock' && r.atStart ? { action: 'cancel' } : { action: 'submit', password: TEST_MASTER_PASSWORD }))
    const s = new Secrets(pathOf(), fakeEnc(), opts)
    await s.unlockAtStart()
    expect((await s.status()).state).toBe('locked')
    expect(await s.get('id', 'password')).toBe('x')
    expect(opts.requests).toEqual([{ mode: 'unlock', retry: false, atStart: true }, { mode: 'unlock', retry: false }])
  })

  it('shares one prompt between parallel requests', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('a', 'password', '1')
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('b', 'sudo', '2')
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(), opts)
    expect(await Promise.all([s.get('a', 'password'), s.get('b', 'sudo')])).toEqual(['1', '2'])
    expect(opts.requests).toHaveLength(1)
  })

  it('migrates passwords saved by version 1 and removes the old backup', async () => {
    const enc = fakeEnc()
    const v1 = (value: string): string => enc.encrypt(value).toString('base64')
    const legacy = { version: 1, entries: { s1: { password: v1('alt-pw'), sudo: v1('sudo-pw') }, s2: { passphrase: v1('pp') } } }
    await fs.writeFile(pathOf(), JSON.stringify(legacy))
    await fs.writeFile(pathOf() + '.bak', JSON.stringify(legacy))
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), enc, opts)
    expect(await s.status()).toMatchObject({ state: 'off', legacy: 2 })
    expect(await s.has('s1')).toEqual({ password: true, passphrase: false })
    expect(await s.get('s1', 'password')).toBe('alt-pw')
    expect(opts.requests).toEqual([{ mode: 'setup', migrate: 2 }])
    expect(await s.get('s1', 'sudo')).toBe('sudo-pw')
    expect(await s.get('s2', 'passphrase')).toBe('pp')
    const raw = JSON.parse(await readFile())
    expect(raw.version).toBe(2)
    expect(raw.entries.s1.password).not.toBe(legacy.entries.s1.password)
    await expect(fs.access(pathOf() + '.bak')).rejects.toThrow()
    expect(await new Secrets(pathOf(), enc, autoUnlock()).get('s2', 'passphrase')).toBe('pp')
  })

  it('discards passwords of version 1 when the user resets them', async () => {
    const enc = fakeEnc()
    await fs.writeFile(pathOf(), JSON.stringify({ version: 1, entries: { s1: { password: enc.encrypt('x').toString('base64') } } }))
    const s = new Secrets(pathOf(), enc, autoUnlock(() => ({ action: 'reset' })))
    expect(await s.get('s1', 'password')).toBeUndefined()
    expect(await s.has('s1')).toEqual({ password: false, passphrase: false })
    expect(await s.status()).toMatchObject({ state: 'off', legacy: 0 })
  })

  it('deletes all saved passwords when the master password is reset', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'password', 'x')
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock(() => ({ action: 'reset' })))
    expect(await s.get('id', 'password')).toBeUndefined()
    expect(JSON.parse(await readFile())).toEqual({ version: 2, entries: {} })
    await expect(fs.access(pathOf() + '.bak')).rejects.toThrow()
  })

  it('changes the master password without re-encrypting the entries', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await s.set('id', 'password', 'x')
    const before = JSON.parse(await readFile()).entries
    await expect(s.change('incorrect-password', 'new-master-password')).rejects.toThrow()
    await s.change(TEST_MASTER_PASSWORD, 'new-master-password')
    expect(JSON.parse(await readFile()).entries).toEqual(before)
    const old = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await expect(old.unlock(TEST_MASTER_PASSWORD)).rejects.toThrow()
    const next = new Secrets(pathOf(), fakeEnc(), autoUnlock(() => ({ action: 'submit', password: 'new-master-password' })))
    expect(await next.get('id', 'password')).toBe('x')
  })

  it('asks again after locking and locks automatically after the set time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const opts = { ...autoUnlock(), autoLockMinutes: () => 5 }
      const s = new Secrets(pathOf(), fakeEnc(), opts)
      await s.set('id', 'password', 'x')
      s.lock()
      expect((await s.status()).state).toBe('locked')
      expect(await s.get('id', 'password')).toBe('x')
      expect(opts.requests.map((r) => r.mode)).toEqual(['setup', 'unlock'])
      vi.advanceTimersByTime(4 * 60_000)
      expect((await s.status()).state).toBe('unlocked')
      vi.advanceTimersByTime(60_000)
      expect((await s.status()).state).toBe('locked')
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the passwords as unreadable when the keyring that protects them is missing', async () => {
    await new Secrets(pathOf(), fakeEnc(), autoUnlock()).set('id', 'password', 'x')
    const opts = autoUnlock()
    const s = new Secrets(pathOf(), fakeEnc(false), opts)
    expect((await s.status()).state).toBe('unreadable')
    expect(await s.get('id', 'password')).toBeUndefined()
    expect(opts.requests).toEqual([{ mode: 'unreadable' }])
  })

  it('does not accept values copied to another entry', async () => {
    const s = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    await s.set('a', 'password', 'secret-a')
    await s.set('b', 'password', 'secret-b')
    const raw = JSON.parse(await readFile())
    raw.entries.b.password = raw.entries.a.password
    await fs.writeFile(pathOf(), JSON.stringify(raw))
    const s2 = new Secrets(pathOf(), fakeEnc(), autoUnlock())
    expect(await s2.get('b', 'password')).toBeUndefined()
    expect(await s2.get('a', 'password')).toBe('secret-a')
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
    expect(keyType(Buffer.from([0, 0]))).toBe('unknown')
    expect(keyType(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]))).toBe('unknown')
  })

  it('merkt sich vertrauenswürdige Hosts', async () => {
    const kh = new KnownHosts(join(dir, 'kh.json'))
    expect(await kh.get('Host', 22)).toBeUndefined()
    await kh.trust('Host', 22, 'ssh-ed25519', 'SHA256:x')
    expect((await new KnownHosts(join(dir, 'kh.json')).get('host', 22))?.fingerprint).toBe('SHA256:x')
    expect(await kh.get('host', 2222)).toBeUndefined()
  })
})

describe.each([
  { protocol: 'ssh', description: 'ssh-ed25519', shown: 'ssh-ed25519', storedHost: 'host', storedType: 'ssh-ed25519' },
  { protocol: 'rdp', description: 'win-test', shown: 'TLS certificate (win-test)', storedHost: 'rdp:host', storedType: 'tls' }
] as const)('verifyHostKey ($protocol)', ({ protocol, description, shown, storedHost, storedType }) => {
  const key: PresentedKey = { protocol, host: 'host', port: 4000, description, fingerprint: 'SHA256:new' }
  const file = (): KnownHosts => new KnownHosts(join(dir, 'verify.json'))

  it('accepts a stored key without a question', async () => {
    await file().trust(storedHost, 4000, storedType, 'SHA256:new')
    const ask = vi.fn()
    expect(await verifyHostKey(file(), key, ask)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks about an unknown key and stores it when confirmed', async () => {
    const ask = vi.fn(() => Promise.resolve({ ok: true as const }))
    expect(await verifyHostKey(file(), key, ask)).toBe(true)
    expect(ask).toHaveBeenCalledExactlyOnceWith({
      kind: 'hostKey',
      host: 'host',
      port: 4000,
      keyType: shown,
      fingerprint: 'SHA256:new',
      previousFingerprint: undefined
    })
    expect(await file().get(storedHost, 4000)).toMatchObject({ keyType: storedType, fingerprint: 'SHA256:new' })
  })

  it('reports a changed key and keeps the stored one when it is rejected', async () => {
    await file().trust(storedHost, 4000, storedType, 'SHA256:old')
    const ask = vi.fn(() => Promise.resolve({ ok: false as const }))
    expect(await verifyHostKey(file(), key, ask)).toBe(false)
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ previousFingerprint: 'SHA256:old' }))
    expect((await file().get(storedHost, 4000))?.fingerprint).toBe('SHA256:old')
  })

  it('does not accept the key stored for the other protocol', async () => {
    await file().trust(protocol === 'ssh' ? 'rdp:host' : 'host', 4000, storedType, 'SHA256:new')
    const ask = vi.fn(() => Promise.resolve({ ok: false as const }))
    expect(await verifyHostKey(file(), key, ask)).toBe(false)
    expect(ask).toHaveBeenCalledOnce()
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

  it('turns the default usernames of older versions into credential profiles', () => {
    // Settings from before the separate RDP default: one name for all sessions, one profile for both protocols
    const old = SettingsSchema.parse({ defaultUsername: 'alice' })
    expect(old.credentials).toEqual([{ id: 'default', name: '', username: 'alice', domain: '' }])
    expect([old.sshCredential, old.rdpCredential]).toEqual(['default', 'default'])
    expect(old).not.toHaveProperty('defaultUsername')
    // An empty RDP default stays empty (the username is then requested when connecting)
    const sshOnly = SettingsSchema.parse({ defaultUsername: 'alice', rdpDefaultUsername: '' })
    expect(sshOnly.credentials.map((c) => c.username)).toEqual(['alice'])
    expect([sshOnly.sshCredential, sshOnly.rdpCredential]).toEqual(['default-ssh', ''])
    // Different names: one profile per protocol
    const both = SettingsSchema.parse({ defaultUsername: 'alice', rdpDefaultUsername: ' CORP\\bob ' })
    expect(both.credentials.map((c) => `${c.id}=${c.username}`)).toEqual(['default-ssh=alice', 'default-rdp=CORP\\bob'])
    expect(defaultUsernameFor(both, 'ssh')).toBe('alice')
    expect(defaultUsernameFor(both, 'rdp')).toBe('CORP\\bob')
    // Invalid values are left out without discarding the other settings
    const bad = SettingsSchema.parse({ defaultUsername: 42, theme: 'dark' })
    expect(bad.credentials).toEqual([])
    expect(bad.theme).toBe('dark')
    // Files with profiles are not migrated again, even if they still contain an old field
    const current = SettingsSchema.parse({ credentials: [], sshCredential: '', defaultUsername: 'alice' })
    expect(current.credentials).toEqual([])
    expect(DEFAULT_SETTINGS.credentials).toEqual([])
    expect(defaultUsernameFor(DEFAULT_SETTINGS, 'ssh')).toBe('')
  })

  it('keeps valid credential profiles and drops invalid or duplicate ones', () => {
    const s = SettingsSchema.parse({
      credentials: [
        { id: 'a', name: ' Admin ', username: ' alice ', domain: 'CORP' },
        { id: 'a', username: 'duplicate' },
        { id: 'bad id', username: 'x' },
        { id: 'b', username: '' },
        { id: 'c', username: 'carol' },
        'nonsense'
      ],
      sshCredential: 'c',
      rdpCredential: 'missing'
    })
    expect(s.credentials).toEqual([
      { id: 'a', name: 'Admin', username: 'alice', domain: 'CORP' },
      { id: 'c', name: '', username: 'carol', domain: '' }
    ])
    expect(defaultUsernameFor(s, 'ssh')).toBe('carol')
    // An unknown default counts as none
    expect(defaultUsernameFor(s, 'rdp')).toBe('')
    expect(credentialLabel(s.credentials[0]!)).toBe('Admin')
    expect(credentialLabel(s.credentials[1]!)).toBe('carol')
    expect(credentialLabel({ id: 'd', name: '', username: 'dave', domain: 'CORP' })).toBe('CORP\\dave')
  })

  it('resolves the login of a session from its username or a credential profile', () => {
    const settings = SettingsSchema.parse({
      credentials: [
        { id: 'lin', username: 'alice' },
        { id: 'win', username: 'admin', domain: 'CORP' }
      ],
      sshCredential: 'lin',
      rdpCredential: 'win'
    })
    const ssh = { protocol: 'ssh' as const, username: '' }
    const rdp = { protocol: 'rdp' as const, username: '' }
    // No username: the default profile of the protocol, as a whole
    expect(resolveLogin(settings, ssh)).toEqual({ username: 'alice', domain: '', profile: settings.credentials[0] })
    expect(resolveLogin(settings, rdp)).toEqual({ username: 'admin', domain: 'CORP', profile: settings.credentials[1] })
    // Own username: never a profile (and so never its password); the domain of the session
    expect(resolveLogin(settings, { ...rdp, username: 'bob', domain: 'LAB' })).toEqual({ username: 'bob', domain: 'LAB', profile: null })
    expect(resolveLogin(settings, { ...rdp, username: 'bob' })).toEqual({ username: 'bob', domain: '', profile: null })
    // A selected profile wins; the domain of the session overrides the one of the profile
    expect(resolveLogin(settings, { ...ssh, credential: 'win' })).toEqual({ username: 'admin', domain: '', profile: settings.credentials[1] })
    expect(resolveLogin(settings, { ...rdp, credential: 'win', domain: '.' }).domain).toBe('.')
    // Unknown profile (deleted, or from another user's shared session): as if none was selected
    expect(resolveLogin(settings, { ...rdp, credential: 'gone' }).username).toBe('admin')
    expect(resolveLogin(settings, { ...rdp, username: 'bob', credential: 'gone' }).profile).toBeNull()
    // No default: nothing, the username is requested
    expect(resolveLogin(DEFAULT_SETTINGS, ssh)).toEqual({ username: '', domain: '', profile: null })
  })
})

describe('StartCommandTrust', () => {
  it('remembers allowed start commands per session and detects changes', async () => {
    const trust = new StartCommandTrust(join(dir, 'trusted_commands.json'))
    expect(await trust.check('shared:a:s1', 'uptime')).toBe('unknown')
    await trust.trust('shared:a:s1', 'uptime')
    expect(await trust.check('shared:a:s1', 'uptime')).toBe('trusted')
    expect(await trust.check('shared:a:s1', 'uptime; id')).toBe('changed')
    // Only a hash is stored, not the command
    expect(await fs.readFile(join(dir, 'trusted_commands.json'), 'utf8')).not.toContain('uptime')
    // Read again from disk
    expect(await new StartCommandTrust(join(dir, 'trusted_commands.json')).check('shared:a:s1', 'uptime')).toBe('trusted')
  })

  it('forgets the commands of a removed shared file', async () => {
    const trust = new StartCommandTrust(join(dir, 'trusted_commands.json'))
    await trust.trust('shared:a:s1', 'uptime')
    await trust.trust('shared:b:s1', 'uptime')
    await trust.forgetPrefix('shared:a:')
    expect(await trust.check('shared:a:s1', 'uptime')).toBe('unknown')
    expect(await trust.check('shared:b:s1', 'uptime')).toBe('trusted')
  })
})
