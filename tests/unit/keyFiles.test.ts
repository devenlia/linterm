import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils } from 'ssh2'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { freeKeyPath, generateKey, publicBlobOf, readPublicKey } from '../../src/main/ssh/keyFiles'
import { KeyGenerateRequestSchema } from '@shared/types'
import { genKey } from '../support/keys'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'linterm-keys-'))
})
const req = { type: 'ed25519' as const, comment: 'alice@example.com', passphrase: '' }

describe('generateKey', () => {
  it('saves a private key only the user can read, and its public key', async () => {
    const path = await generateKey({ ...req, path: join(dir, 'new', 'id_ed25519') })
    const key = utils.parseKey(await fs.readFile(path))
    if (key instanceof Error) throw key
    const line = `ssh-ed25519 ${key.getPublicSSH().toString('base64')} alice@example.com`
    expect((await fs.readFile(`${path}.pub`, 'utf8')).trim()).toBe(line)
    expect((await readPublicKey(path))?.line).toBe(line)
    if (process.platform !== 'win32') expect((await fs.stat(path)).mode & 0o777).toBe(0o600)
  })

  it('encrypts the key with the passphrase and still shows the public key without it', async () => {
    const path = await generateKey({ ...req, path: join(dir, 'key'), passphrase: 'correct horse' })
    const text = await fs.readFile(path, 'utf8')
    expect(utils.parseKey(text)).toBeInstanceOf(Error)
    expect(utils.parseKey(text, 'correct horse')).not.toBeInstanceOf(Error)
    const line = (await fs.readFile(`${path}.pub`, 'utf8')).trim()
    expect((await readPublicKey(path))?.line).toBe(line)
    await fs.rm(`${path}.pub`)
    expect((await readPublicKey(path))?.line).toBe(line.replace(' alice@example.com', ''))
  })

  it('creates RSA keys with 4096 bits', async () => {
    const path = await generateKey({ ...req, type: 'rsa', path: join(dir, 'rsa') })
    const info = await readPublicKey(path)
    expect(info?.type).toBe('ssh-rsa')
    // Modulus of 512 bytes plus exponent, type and lengths
    expect(Buffer.from(info!.line.split(' ')[1]!, 'base64').length).toBeGreaterThan(512)
  }, 30_000)

  it('never overwrites a private or public key', async () => {
    for (const taken of ['a', 'b.pub']) {
      await fs.writeFile(join(dir, taken), 'keep')
      await expect(generateKey({ ...req, path: join(dir, taken.replace('.pub', '')) })).rejects.toThrow('already exists')
      expect(await fs.readFile(join(dir, taken), 'utf8')).toBe('keep')
    }
    expect((await fs.readdir(dir)).sort()).toEqual(['a', 'b.pub'])
  })

  it('refuses relative paths and names of public keys', async () => {
    await expect(generateKey({ ...req, path: 'id_ed25519' })).rejects.toThrow('full path')
    await expect(generateKey({ ...req, path: join(dir, 'id.pub') })).rejects.toThrow('.pub')
  })

  it('generates another key if ssh2 returns an unreadable one', async () => {
    const spy = vi.spyOn(utils, 'generateKeyPair').mockImplementationOnce(((_type: string, _opts: unknown, cb: (e: null, k: unknown) => void) => {
      cb(null, { private: 'broken', public: 'broken' })
    }) as never)
    const path = await generateKey({ ...req, path: join(dir, 'key') })
    expect(spy).toHaveBeenCalledTimes(2)
    expect(utils.parseKey(await fs.readFile(path))).not.toBeInstanceOf(Error)
    spy.mockRestore()
  })

  it('rejects comments with line breaks', () => {
    expect(KeyGenerateRequestSchema.safeParse({ ...req, path: '/k', comment: 'a\nssh-ed25519 AAAA' }).success).toBe(false)
    expect(KeyGenerateRequestSchema.safeParse({ ...req, path: '/k', comment: 'Jörg’s laptop' }).success).toBe(true)
  })
})

describe('freeKeyPath', () => {
  it('skips names that are used by a private or public key', async () => {
    expect(await freeKeyPath(dir, 'id')).toBe(join(dir, 'id'))
    await fs.writeFile(join(dir, 'id'), '')
    await fs.writeFile(join(dir, 'id_2.pub'), '')
    expect(await freeKeyPath(dir, 'id')).toBe(join(dir, 'id_3'))
  })
})

describe('readPublicKey', () => {
  it('needs the passphrase for encrypted PEM files without a .pub file', async () => {
    const pem = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs1', format: 'pem', cipher: 'aes-128-cbc', passphrase: 'secret' }
    }).privateKey
    const path = join(dir, 'old')
    await fs.writeFile(path, pem)
    expect(await readPublicKey(path)).toBeNull()
    expect(await readPublicKey(path, 'incorrect')).toBeNull()
    const info = await readPublicKey(path, 'secret')
    expect(info?.type).toBe('ssh-rsa')
    await fs.writeFile(`${path}.pub`, `${info!.line} old key\n`)
    expect((await readPublicKey(path))?.line).toBe(`${info!.line} old key`)
  })

  it('ignores a .pub file that belongs to another key', async () => {
    const key = genKey({ passphrase: 'secret', cipher: 'aes256-ctr', rounds: 4 })
    const other = genKey({ comment: 'other' })
    const path = join(dir, 'key')
    await fs.writeFile(path, key.private)
    await fs.writeFile(`${path}.pub`, other.public)
    expect((await readPublicKey(path))?.line).toBe(key.public.trim())
  })

  it('reads the public part of encrypted PuTTY files', () => {
    const blob = genKey().public.split(' ')[1]!
    const lines = [blob.slice(0, 64), blob.slice(64)]
    const ppk = ['PuTTY-User-Key-File-2: ssh-ed25519', 'Encryption: aes256-cbc', 'Comment: demo key', 'Public-Lines: 2', ...lines, 'Private-Lines: 1', 'AAAA'].join('\r\n')
    expect(publicBlobOf(ppk)).toEqual({ blob: Buffer.from(blob, 'base64'), comment: 'demo key' })
  })

  it('keeps the result on one line even if the comment has line breaks', async () => {
    const path = join(dir, 'key')
    // ssh2 cannot read the public key file it creates for such a comment, so only the private key is checked
    let key: string
    do key = utils.generateKeyPairSync('ed25519', { comment: 'a\nssh-rsa AAAA' }).private
    while (utils.parseKey(key) instanceof Error)
    await fs.writeFile(path, key)
    expect((await readPublicKey(path))?.line).toMatch(/^ssh-ed25519 \S+ a ssh-rsa AAAA$/)
  })

  it('rejects damaged and unrelated files', async () => {
    const path = join(dir, 'file')
    await fs.writeFile(path, 'not a key')
    await expect(readPublicKey(path)).rejects.toThrow('not a valid private SSH key')
    await expect(readPublicKey(join(dir, 'missing'))).rejects.toThrow('could not be read')
    const cut = Buffer.concat([Buffer.from('openssh-key-v1\0'), Buffer.from([0xff, 0xff, 0xff, 0xff])]).toString('base64')
    expect(publicBlobOf(`-----BEGIN OPENSSH PRIVATE KEY-----\n${cut}\n-----END OPENSSH PRIVATE KEY-----`)).toBeNull()
  })
})
