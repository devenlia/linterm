import { promises as fs } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize } from 'node:path'
import { utils, type ParsedKey } from 'ssh2'
import { KEY_FILE_MAX_BYTES, type KeyGenerateRequest, type NewKeyDefaults, type NewKeyType, type PublicKeyInfo } from '@shared/types'
import { t } from '@shared/i18n'
import { fingerprint } from './KnownHosts'
import { expandHome } from './SshManager'

type KeyPair = ReturnType<typeof utils.generateKeyPairSync>

const RSA_BITS = 4096
/** Same as ssh-keygen */
const KDF_ROUNDS = 16
const DEFAULT_NAMES: Record<NewKeyType, string> = { ed25519: 'id_ed25519', rsa: 'id_rsa' }

async function exists(path: string): Promise<boolean> {
  try {
    await fs.lstat(path)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

/** First name in `dir` for which neither a private nor a public key file exists */
export async function freeKeyPath(dir: string, name: string): Promise<string> {
  for (let i = 1; ; i++) {
    const path = join(dir, i === 1 ? name : `${name}_${i}`)
    if (!(await exists(path)) && !(await exists(`${path}.pub`))) return path
  }
}

/** Suggestions for a new key: comment as in ssh-keygen and unused files in ~/.ssh */
export async function newKeyDefaults(): Promise<NewKeyDefaults> {
  const dir = join(homedir(), '.ssh')
  let user = ''
  try {
    user = userInfo().username
  } catch {
    /* The system does not know the user (e.g. in containers): the comment is only the computer name */
  }
  return {
    comment: user ? `${user}@${hostname()}` : hostname(),
    paths: { ed25519: await freeKeyPath(dir, DEFAULT_NAMES.ed25519), rsa: await freeKeyPath(dir, DEFAULT_NAMES.rsa) }
  }
}

function generatePair(type: NewKeyType, comment: string, passphrase: string): Promise<KeyPair> {
  const opts = { comment, ...(passphrase ? { passphrase, cipher: 'aes256-ctr', rounds: KDF_ROUNDS } : {}) }
  return new Promise((resolve, reject) => {
    const done = (err: Error | null, pair: KeyPair): void => (err ? reject(err) : resolve(pair))
    if (type === 'rsa') utils.generateKeyPair('rsa', { ...opts, bits: RSA_BITS }, done)
    else utils.generateKeyPair('ed25519', opts, done)
  })
}

/** ssh2 creates an unreadable Ed25519 key in about one of 200 cases, so every key is read back before it is used. */
function isUsable(pair: KeyPair, passphrase: string): boolean {
  const priv = utils.parseKey(pair.private, passphrase || undefined)
  const pub = utils.parseKey(pair.public)
  if (priv instanceof Error || pub instanceof Error) return false
  const data = Buffer.from('LinTerm')
  const signature = priv.sign(data)
  return !(signature instanceof Error) && priv.getPublicSSH().equals(pub.getPublicSSH()) && pub.verify(data, signature) === true
}

/** Creates a key pair and saves it as `path` and `path`.pub. Existing files are never overwritten. */
export async function generateKey(req: KeyGenerateRequest): Promise<string> {
  const path = normalize(expandHome(req.path.trim()))
  if (!isAbsolute(path)) throw new Error(t('Enter a full path, for example ~/.ssh/id_ed25519.'))
  if (path.toLowerCase().endsWith('.pub')) throw new Error(t('The name of the private key file must not end with “.pub”.'))
  const pubPath = `${path}.pub`
  for (const p of [path, pubPath]) {
    if (await exists(p)) throw new Error(t('“{name}” already exists.', { name: basename(p) }))
  }

  let pair: KeyPair | null = null
  for (let attempt = 0; attempt < 20 && !pair; attempt++) {
    const candidate = await generatePair(req.type, req.comment.trim(), req.passphrase)
    if (isUsable(candidate, req.passphrase)) pair = candidate
  }
  if (!pair) throw new Error(t('The key could not be generated.'))

  await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 })
  // "wx": fails if the file was created in the meantime
  await writeNew(path, endWithNewline(pair.private), 0o600)
  try {
    await writeNew(pubPath, endWithNewline(pair.public), 0o644)
  } catch (err) {
    // Without its public part, the new private key would only be in the way
    await fs.rm(path, { force: true })
    throw err
  }
  return path
}

const endWithNewline = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`)

async function writeNew(path: string, content: string, mode: number): Promise<void> {
  try {
    await fs.writeFile(path, content, { flag: 'wx', mode })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(t('“{name}” already exists.', { name: basename(path) }), { cause: err })
    throw err
  }
}

/**
 * Public key in encrypted private key files: the OpenSSH format and the PuTTY format store it
 * unencrypted. Returns null for other formats (e.g. encrypted PEM files).
 */
export function publicBlobOf(text: string): { blob: Buffer; comment: string } | null {
  const openssh = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END OPENSSH PRIVATE KEY-----/.exec(text)
  if (openssh) {
    const data = Buffer.from(openssh[1]!, 'base64')
    const magic = 'openssh-key-v1\0'
    if (data.toString('latin1', 0, magic.length) !== magic) return null
    let pos = magic.length
    const next = (): Buffer | null => {
      if (pos + 4 > data.length) return null
      const end = pos + 4 + data.readUInt32BE(pos)
      if (end > data.length) return null
      const value = data.subarray(pos + 4, end)
      pos = end
      return value
    }
    // Cipher, key derivation and its options, then the number of keys
    if (!next() || !next() || !next()) return null
    pos += 4
    const blob = next()
    return blob ? { blob, comment: '' } : null
  }
  if (text.startsWith('PuTTY-User-Key-File-')) {
    const lines = text.split(/\r?\n/)
    const at = lines.findIndex((l) => l.startsWith('Public-Lines: '))
    if (at < 0) return null
    const count = Number(lines[at]!.slice('Public-Lines: '.length))
    if (!Number.isInteger(count) || count < 1) return null
    const comment = lines.find((l) => l.startsWith('Comment: '))?.slice('Comment: '.length) ?? ''
    return { blob: Buffer.from(lines.slice(at + 1, at + 1 + count).join(''), 'base64'), comment }
  }
  return null
}

/** Parses a public key blob ("ssh-ed25519" etc. is its first field) */
function parseBlob(blob: Buffer): ParsedKey | null {
  if (blob.length < 4) return null
  const type = blob.toString('latin1', 4, 4 + blob.readUInt32BE(0))
  if (!/^[\w@.-]+$/.test(type)) return null
  const key = utils.parseKey(`${type} ${blob.toString('base64')}`)
  return key instanceof Error ? null : key
}

function describe(key: ParsedKey, comment: string): PublicKeyInfo {
  const blob = key.getPublicSSH()
  // The comment comes from a file: a line break in it would add a second line to authorized_keys
  // eslint-disable-next-line no-control-regex -- control characters are what is removed here
  const clean = comment.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()
  return { line: [key.type, blob.toString('base64'), clean].filter(Boolean).join(' '), type: key.type, fingerprint: fingerprint(blob) }
}

/**
 * Public key of a private key file. Null: it can only be read with the (correct) passphrase, because the
 * file stores it encrypted and there is no .pub file.
 */
export async function readPublicKey(path: string, passphrase?: string): Promise<PublicKeyInfo | null> {
  const full = expandHome(path)
  const read = async (file: string): Promise<string> => {
    const st = await fs.stat(file)
    if (!st.isFile() || st.size > KEY_FILE_MAX_BYTES) throw new Error('not a key file')
    return fs.readFile(file, 'utf8')
  }
  const text = await read(full).catch(() => {
    throw new Error(t('“{path}” could not be read.', { path }))
  })
  const parsed = utils.parseKey(text, passphrase)
  if (!(parsed instanceof Error)) return describe(parsed, parsed.comment)
  if (!/encrypted|passphrase/i.test(parsed.message) && passphrase === undefined) throw new Error(t('The file is not a valid private SSH key.'))

  const pubText = await read(`${full}.pub`).catch(() => null)
  const pub = pubText === null ? null : utils.parseKey(pubText)
  const pubKey = pub instanceof Error ? null : pub
  const stored = publicBlobOf(text)
  const key = stored && parseBlob(stored.blob)
  if (key) {
    // The comment is encrypted in OpenSSH files; the .pub file has it, if it belongs to this key
    const comment = stored.comment || (pubKey?.getPublicSSH().equals(key.getPublicSSH()) ? pubKey.comment : '')
    return describe(key, comment)
  }
  return pubKey ? describe(pubKey, pubKey.comment) : null
}
