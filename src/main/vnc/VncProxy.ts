import { randomBytes } from 'node:crypto'
import type net from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { t } from '@shared/i18n'
import { errorFields } from '@shared/appLog'
import { logger, type Logger } from '../log/AppLog'
import { connectTcp, type OpenSocket } from '../net/connectTcp'
import { failure } from '../net/connectionError'
import { rfbHandshake, VncLoginFailed, VncLoginRequired, type VncCredentials } from './rfbHandshake'

/**
 * Connects the viewer in the window (noVNC) with a VNC server.
 * - The login takes place here, before the viewer connects: it never sees a password.
 * - Listens on 127.0.0.1 only; every connection needs a one-time ticket and leads to the server that was opened for it.
 */

export interface VncTarget {
  connId: string
  host: string
  port: number
  /** Use the login with an account if the server offers several */
  preferAccount: boolean
  /** Asks for the login; null cancels. `retry`: the server refused the last one. */
  login(kind: 'password' | 'account', retry: boolean): Promise<VncCredentials | null>
  /** The connection ended after a successful login */
  onClose?(): void
}

/** Time the viewer has to connect after the login */
const TICKET_TTL_MS = 30_000
/** Stop reading from the server while the viewer has this much left to process */
const BUFFER_MAX = 8 * 1024 * 1024
const PATH = '/vnc/'

interface Ticket {
  connId: string
  socket: net.Socket
  timer: NodeJS.Timeout
}

export class VncProxy {
  private starting: Promise<{ server: WebSocketServer; port: number }> | null = null
  private readonly tickets = new Map<string, Ticket>()
  /** What ends the attempts and connections of a tab */
  private readonly active = new Map<string, Set<() => void>>()

  constructor(
    private readonly log: Logger = logger('vnc'),
    private readonly openSocket?: OpenSocket
  ) {}

  /** Connects and signs in. Returns the address for the viewer; fails with a message for the user. */
  async connect(target: VncTarget): Promise<string> {
    this.close(target.connId)
    const abort = new AbortController()
    const release = this.track(target.connId, () => abort.abort())
    try {
      const socket = await this.signIn(target, abort.signal)
      const { port } = await this.start().catch((err: unknown) => {
        socket.destroy()
        throw err
      })
      if (abort.signal.aborted) {
        socket.destroy()
        throw new Error(t('Cancelled'))
      }
      if (target.onClose) socket.once('close', target.onClose)
      const token = randomBytes(32).toString('hex')
      const drop = (): void => {
        this.tickets.delete(token)
        socket.destroy()
      }
      this.tickets.set(token, { connId: target.connId, socket, timer: setTimeout(drop, TICKET_TTL_MS) })
      return `ws://127.0.0.1:${port}${PATH}${token}`
    } finally {
      release()
    }
  }

  private async signIn(target: VncTarget, signal: AbortSignal): Promise<net.Socket> {
    const startedAt = Date.now()
    let credentials: VncCredentials | null = null
    for (;;) {
      const socket = await connectTcp({ protocol: 'vnc', host: target.host, port: target.port }, signal, this.openSocket).catch((err: unknown) => {
        // The tab of a remote screen shows one text without further tips
        const { error, tips = [] } = failure(err)
        throw new Error([error, ...tips.slice(0, 1)].join(' '), { cause: err })
      })
      const onAbort = (): void => void socket.destroy()
      signal.addEventListener('abort', onAbort, { once: true })
      socket.on('error', () => undefined) // reported by the end of the connection
      let ask: { kind: 'password' | 'account'; retry: boolean }
      try {
        const login = await rfbHandshake(socket, credentials, target.preferAccount)
        socket.setNoDelay(true)
        socket.setKeepAlive(true, 30_000)
        this.log.info('Signed in', { connId: target.connId, method: login, durationMs: Date.now() - startedAt })
        return socket
      } catch (err) {
        socket.destroy()
        if (signal.aborted) throw new Error(t('Cancelled'), { cause: err })
        if (err instanceof VncLoginRequired) ask = { kind: err.login, retry: false }
        else if (err instanceof VncLoginFailed) {
          this.log.warn('Login failed', { connId: target.connId })
          ask = { kind: err.login, retry: true }
        } else throw err
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
      // Not connected while the user types: servers end logins that take too long
      credentials = await target.login(ask.kind, ask.retry)
      if (!credentials || signal.aborted) throw new Error(t('Cancelled'))
    }
  }

  private start(): Promise<{ server: WebSocketServer; port: number }> {
    this.starting ??= new Promise<{ server: WebSocketServer; port: number }>((resolve, reject) => {
      const server = new WebSocketServer({
        host: '127.0.0.1',
        port: 0,
        maxPayload: 16 * 1024 * 1024,
        verifyClient: ({ req }: { req: { url?: string } }) => this.tickets.has(tokenOf(req.url))
      })
      server.on('listening', () => resolve({ server, port: (server.address() as net.AddressInfo).port }))
      server.on('error', reject)
      server.on('connection', (ws, req) => this.bridge(ws, tokenOf(req.url)))
    }).catch((err: unknown) => {
      this.starting = null
      throw err
    })
    return this.starting
  }

  private bridge(ws: WebSocket, token: string): void {
    const ticket = this.tickets.get(token)
    this.tickets.delete(token) // valid once
    ws.on('error', () => undefined) // followed by 'close'
    if (!ticket) return ws.close()
    clearTimeout(ticket.timer)
    const { socket, connId } = ticket
    const startedAt = Date.now()
    let ended = false
    const end = (reason: string, err?: unknown): void => {
      if (ended) return
      ended = true
      this.log.info('Connection ended', { connId, reason, durationMs: Date.now() - startedAt, ...(err === undefined ? {} : errorFields(err)) })
      release()
      socket.destroy()
      ws.close()
    }
    const release = this.track(connId, () => end('app'))
    ws.on('close', () => end('viewer'))
    socket.on('error', (err) => end('error', err))
    socket.on('close', () => end('server'))

    socket.on('data', (chunk: Buffer) => {
      if (ws.readyState !== ws.OPEN) return
      ws.send(chunk, () => {
        if (!ended && socket.isPaused() && ws.bufferedAmount < BUFFER_MAX / 2) socket.resume()
      })
      if (ws.bufferedAmount > BUFFER_MAX) socket.pause()
    })
    socket.pause()

    // The viewer expects the start of a connection as well: offer it one without a login
    let step: 'version' | 'type' | 'open' = 'version'
    let pending = Buffer.alloc(0)
    ws.on('message', (message: Buffer) => {
      if (step === 'open') return void socket.write(message)
      pending = Buffer.concat([pending, message])
      if (step === 'version' && pending.length >= 12) {
        pending = pending.subarray(12)
        step = 'type'
        ws.send(Buffer.from([1, 1]))
      }
      if (step === 'type' && pending.length >= 1) {
        const rest = pending.subarray(1)
        step = 'open'
        ws.send(Buffer.alloc(4))
        if (rest.length) socket.write(rest)
        socket.resume()
      }
    })
    ws.send(Buffer.from('RFB 003.008\n', 'latin1'))
    if (socket.destroyed) end('server')
  }

  private track(connId: string, stop: () => void): () => void {
    const set = this.active.get(connId) ?? new Set()
    set.add(stop)
    this.active.set(connId, set)
    return () => {
      set.delete(stop)
      if (set.size === 0 && this.active.get(connId) === set) this.active.delete(connId)
    }
  }

  /** Ends everything that belongs to a tab */
  close(connId: string): void {
    for (const [token, ticket] of this.tickets) {
      if (ticket.connId !== connId) continue
      clearTimeout(ticket.timer)
      ticket.socket.destroy()
      this.tickets.delete(token)
    }
    for (const stop of [...(this.active.get(connId) ?? [])]) stop()
  }

  closeAll(): void {
    for (const id of new Set([...this.active.keys(), ...[...this.tickets.values()].map((x) => x.connId)])) this.close(id)
  }

  stop(): void {
    this.closeAll()
    void this.starting?.then(({ server }) => server.close())
    this.starting = null
  }
}

function tokenOf(url: string | undefined): string {
  return url?.startsWith(PATH) ? url.slice(PATH.length) : ''
}
