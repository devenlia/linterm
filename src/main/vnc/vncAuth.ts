import { createCipheriv, createHash, randomBytes } from 'node:crypto'

/** Password checks of the RFB protocol, calculated here so that the password never reaches the window */

/** Only this many characters of a VNC password count, a limit of the protocol */
const VNC_PASSWORD_LENGTH = 8

/** Answer to the challenge of "VNC authentication": DES with the password as the key */
export function vncChallengeResponse(password: string, challenge: Buffer): Buffer {
  const key = Buffer.alloc(VNC_PASSWORD_LENGTH)
  Buffer.from(password, 'latin1').copy(key, 0, 0, VNC_PASSWORD_LENGTH)
  // The protocol uses the bits of every key byte in reverse order
  for (let i = 0; i < key.length; i++) key[i] = reverseBits(key[i]!)
  // Triple DES with three equal keys is DES, which OpenSSL no longer offers on its own
  const cipher = createCipheriv('des-ede3', Buffer.concat([key, key, key]), null)
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(challenge), cipher.final()])
}

function reverseBits(byte: number): number {
  let out = 0
  for (let i = 0; i < 8; i++) if (byte & (1 << i)) out |= 0x80 >> i
  return out
}

export interface ArdParameters {
  generator: number
  prime: Buffer
  serverKey: Buffer
}

/** Longest username and password of a macOS login in bytes */
export const ARD_FIELD_MAX = 63
/** Limits for the key sent by the server: smaller is broken, larger would only keep the CPU busy */
export const ARD_KEY_MIN = 64
export const ARD_KEY_MAX = 1024

/** Login with a macOS account ("Apple Remote Desktop"): Diffie-Hellman key exchange, then AES */
export function ardResponse(p: ArdParameters, username: string, password: string, random: (size: number) => Buffer = randomBytes): Buffer {
  const size = p.prime.length
  const prime = toBigInt(p.prime)
  if (prime < 3n) throw new Error('invalid key exchange')
  const secret = toBigInt(random(size)) % prime
  const publicKey = toBuffer(modPow(BigInt(p.generator), secret, prime), size)
  const shared = toBuffer(modPow(toBigInt(p.serverKey), secret, prime), size)
  // Two fields of 64 bytes that end with a zero; the rest is random
  const credentials = random(128)
  writeField(credentials, 0, username)
  writeField(credentials, 64, password)
  const cipher = createCipheriv('aes-128-ecb', createHash('md5').update(shared).digest(), null)
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(credentials), cipher.final(), publicKey])
}

function writeField(target: Buffer, offset: number, value: string): void {
  const data = Buffer.from(value, 'utf8').subarray(0, ARD_FIELD_MAX)
  data.copy(target, offset)
  target[offset + data.length] = 0
}

function toBigInt(data: Buffer): bigint {
  return data.length ? BigInt('0x' + data.toString('hex')) : 0n
}

function toBuffer(value: bigint, size: number): Buffer {
  return Buffer.from(value.toString(16).padStart(size * 2, '0'), 'hex')
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n
  let b = base % modulus
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % modulus
    b = (b * b) % modulus
  }
  return result
}
