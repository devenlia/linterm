import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb, type ScryptOptions } from 'node:crypto'
import { z } from 'zod'

/**
 * Crypto for saved passwords.
 *
 * A random 256-bit data key encrypts every saved value with AES-256-GCM. The data key itself is
 * encrypted ("wrapped") with a key derived from the master password via scrypt. Changing the
 * master password therefore only re-wraps the data key.
 */

export const KdfSchema = z.object({
  name: z.literal('scrypt'),
  N: z.number().int().min(2).max(2 ** 24),
  r: z.number().int().min(1).max(32),
  p: z.number().int().min(1).max(16),
  salt: z.string().min(1).max(200)
})
export type Kdf = z.infer<typeof KdfSchema>
export type KdfParams = Pick<Kdf, 'N' | 'r' | 'p'>

/** About 128 MiB of memory per derivation (128 · N · r bytes). */
export const DEFAULT_KDF: KdfParams = { N: 2 ** 17, r: 8, p: 1 }

const IV_LEN = 12
const TAG_LEN = 16
const KEY_LEN = 32
const KEY_AAD = Buffer.from('linterm-vault-key-v1')

export class WrongMasterPassword extends Error {
  constructor() {
    super('Incorrect master password')
  }
}

function scrypt(password: string, salt: Buffer, params: KdfParams): Promise<Buffer> {
  const opts: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: 256 * params.N * params.r + 1024 * 1024 }
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFC'), salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key)))
  )
}

/** iv | tag | ciphertext */
export function seal(key: Buffer, plain: Buffer, aad: Buffer): Buffer {
  const iv = randomBytes(IV_LEN)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad)
  const ct = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ct])
}

/** Throws if the data was changed or the key is wrong. */
export function open(key: Buffer, sealed: Buffer, aad: Buffer): Buffer {
  if (sealed.length < IV_LEN + TAG_LEN) throw new Error('Invalid encrypted data')
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV_LEN))
  decipher.setAAD(aad)
  decipher.setAuthTag(sealed.subarray(IV_LEN, IV_LEN + TAG_LEN))
  return Buffer.concat([decipher.update(sealed.subarray(IV_LEN + TAG_LEN)), decipher.final()])
}

/** Binds a value to its entry so that encrypted values cannot be swapped between sessions. */
export const entryAad = (id: string, kind: string): Buffer => Buffer.from(`linterm-entry-v1\0${id}\0${kind}`)

export function encryptEntry(dataKey: Buffer, id: string, kind: string, value: string): string {
  return seal(dataKey, Buffer.from(value, 'utf8'), entryAad(id, kind)).toString('base64')
}

export function decryptEntry(dataKey: Buffer, id: string, kind: string, value: string): string {
  return open(dataKey, Buffer.from(value, 'base64'), entryAad(id, kind)).toString('utf8')
}

/** Creates a new data key and wraps it with the master password. */
export async function createDataKey(
  master: string,
  params: KdfParams = DEFAULT_KDF
): Promise<{ dataKey: Buffer; kdf: Kdf; wrapped: Buffer }> {
  const dataKey = randomBytes(KEY_LEN)
  const { kdf, wrapped } = await wrapDataKey(dataKey, master, params)
  return { dataKey, kdf, wrapped }
}

/** Wraps an existing data key with a (new) master password and a new salt. */
export async function wrapDataKey(dataKey: Buffer, master: string, params: KdfParams): Promise<{ kdf: Kdf; wrapped: Buffer }> {
  const salt = randomBytes(16)
  const kek = await scrypt(master, salt, params)
  try {
    return { kdf: { name: 'scrypt', ...params, salt: salt.toString('base64') }, wrapped: seal(kek, dataKey, KEY_AAD) }
  } finally {
    kek.fill(0)
  }
}

/** Throws `WrongMasterPassword` if the master password does not match. */
export async function unwrapDataKey(kdf: Kdf, wrapped: Buffer, master: string): Promise<Buffer> {
  const kek = await scrypt(master, Buffer.from(kdf.salt, 'base64'), kdf)
  try {
    const key = open(kek, wrapped, KEY_AAD)
    if (key.length !== KEY_LEN) throw new WrongMasterPassword()
    return key
  } catch {
    throw new WrongMasterPassword()
  } finally {
    kek.fill(0)
  }
}
