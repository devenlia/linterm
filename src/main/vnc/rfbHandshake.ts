import type net from 'node:net'
import { t } from '@shared/i18n'
import { ARD_KEY_MAX, ARD_KEY_MIN, ardResponse, vncChallengeResponse } from './vncAuth'

/** Start of a VNC connection (RFB protocol, RFC 6143): version, security type and login */

const NONE = 1
const VNC_AUTH = 2
const ARD = 30

export type VncLoginKind = 'none' | 'password' | 'account'
export interface VncCredentials {
  username: string
  password: string
}

/** The server needs a login that was not passed */
export class VncLoginRequired extends Error {
  constructor(readonly login: 'password' | 'account') {
    super('login required')
  }
}
/** The server refused the login */
export class VncLoginFailed extends Error {
  constructor(readonly login: 'password' | 'account') {
    super('login failed')
  }
}

const REASON_MAX = 1000
const HANDSHAKE_TIMEOUT_MS = 20_000

/**
 * Signs in to the server. Afterwards the connection waits for the first message of the viewer (ClientInit).
 * The socket is paused; data that already arrived stays in it.
 */
export async function rfbHandshake(socket: net.Socket, credentials: VncCredentials | null, preferAccount: boolean): Promise<VncLoginKind> {
  const reader = new Reader(socket)
  const greeting = (await reader.read(12)).toString('latin1')
  const version = /^RFB (\d{3})\.(\d{3})\n$/.exec(greeting)
  if (!version) throw new Error(t('The server does not support VNC.'))
  // Other numbers are in use, e.g. 3.889 on macOS; they stand for 3.8
  const major = Number(version[1])
  const minor = major > 3 || Number(version[2]) >= 8 ? 8 : Number(version[2]) === 7 ? 7 : 3
  socket.write(`RFB 003.00${minor}\n`)

  const type = minor === 3 ? await assignedType(reader) : await selectType(reader, socket, credentials, preferAccount)
  if (type === VNC_AUTH) {
    const challenge = await reader.read(16)
    if (!credentials) throw new VncLoginRequired('password')
    socket.write(vncChallengeResponse(credentials.password, challenge))
  } else if (type === ARD) {
    const head = await reader.read(4)
    const size = head.readUInt16BE(2)
    if (size < ARD_KEY_MIN || size > ARD_KEY_MAX) throw new Error(t('The server sent an invalid response.'))
    const prime = await reader.read(size)
    const serverKey = await reader.read(size)
    if (!credentials) throw new VncLoginRequired('account')
    socket.write(ardResponse({ generator: head.readUInt16BE(0), prime, serverKey }, credentials.username, credentials.password))
  }
  // Without a login, only version 3.8 sends a result
  if (type !== NONE || minor === 8) {
    const result = (await reader.read(4)).readUInt32BE(0)
    if (result !== 0) {
      if (type === NONE) throw new Error(refused(await reader.reason().catch(() => '')))
      throw new VncLoginFailed(type === ARD ? 'account' : 'password')
    }
  }
  return type === NONE ? 'none' : type === VNC_AUTH ? 'password' : 'account'
}

async function assignedType(reader: Reader): Promise<number> {
  const type = (await reader.read(4)).readUInt32BE(0)
  if (type === 0) throw new Error(refused(await reader.reason()))
  if (type !== NONE && type !== VNC_AUTH) throw unsupported([type])
  return type
}

async function selectType(reader: Reader, socket: net.Socket, credentials: VncCredentials | null, preferAccount: boolean): Promise<number> {
  const count = (await reader.read(1))[0]!
  if (count === 0) throw new Error(refused(await reader.reason()))
  const offered = [...(await reader.read(count))]
  // macOS offers both; a username in the session means the login with an account
  const order = preferAccount ? [NONE, ARD, VNC_AUTH] : [NONE, VNC_AUTH, ARD]
  const type = order.find((x) => offered.includes(x))
  if (type === undefined) throw unsupported(offered)
  // Ask before the login starts, so that the server does not count an attempt that never ends
  if (type !== NONE && !credentials) throw new VncLoginRequired(type === ARD ? 'account' : 'password')
  socket.write(Buffer.from([type]))
  return type
}

function refused(reason: string): string {
  return reason ? t('The server refused the connection: {reason}', { reason }) : t('The server refused the connection.')
}

function unsupported(types: number[]): Error {
  return new Error(
    t('The server requires a login method that is not supported ({types}). Enable VNC password authentication on the server.', { types: types.join(', ') })
  )
}

/** Reads fixed amounts of data from a paused socket */
class Reader {
  constructor(private readonly socket: net.Socket) {
    socket.pause()
  }

  read(size: number): Promise<Buffer> {
    const { socket } = this
    return new Promise((resolve, reject) => {
      const attempt = (): void => {
        const data = socket.read(size) as Buffer | null
        // At the end of the connection, read() returns what is left
        if (data && data.length === size) finish(() => resolve(data))
        else if (data || socket.readableEnded || socket.destroyed) onEnd()
      }
      const onEnd = (): void => finish(() => reject(new Error(t('The connection was closed by the server.'))))
      const timer = setTimeout(() => finish(() => reject(new Error(t('The server did not respond in time.')))), HANDSHAKE_TIMEOUT_MS)
      const finish = (done: () => void): void => {
        clearTimeout(timer)
        socket.off('readable', attempt)
        socket.off('end', onEnd)
        socket.off('close', onEnd)
        done()
      }
      socket.on('readable', attempt)
      socket.on('end', onEnd)
      socket.on('close', onEnd)
      attempt()
    })
  }

  /** Text of the server that explains an error; shown to the user, so without control characters */
  async reason(): Promise<string> {
    const size = (await this.read(4)).readUInt32BE(0)
    if (size === 0 || size > REASON_MAX) return ''
    return (await this.read(size)).toString('utf8').replace(/\p{Cc}+/gu, ' ').trim()
  }
}
