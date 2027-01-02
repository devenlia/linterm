import { createHash, randomBytes } from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  decodeRequest,
  encodeError,
  encodeResponse,
  GENERAL_ERROR,
  NEGOTIATION_ERROR,
  RDCLEANPATH_VERSION,
  selectedProtocol,
  tpktLength
} from './rdcleanpath'
import { ActivationFilter } from './activationFilter'
import { t } from '@shared/i18n'
import { errorFields, type LogFields } from '@shared/appLog'
import { logger, type Logger } from '../log/AppLog'
import type { OpenSocket } from '../net/connectTcp'

/**
 * Lokaler RDCleanPath-Proxy für IronRDP.
 * - lauscht nur auf 127.0.0.1
 * - jede Verbindung braucht ein einmaliges Ticket (Zufallswert) und darf nur das
 *   dafür freigegebene Ziel ansteuern
 * - Server-Zertifikat: beim ersten Kontakt bestätigen lassen, danach prüfen (TOFU)
 */

export interface RdpTicket {
  connId: string
  host: string
  port: number
  /** Zertifikat prüfen/bestätigen; true = vertrauen */
  verifyCertificate(fingerprint: string, subject: string): Promise<boolean>
  /** Fehler beim Aufbau (für verständliche Meldungen) */
  onError?(message: string): void
  /** The certificate was accepted and the connection is open; the sign-in follows */
  onOpen?(): void
  /** End of an open connection */
  onClose?(error?: string): void
}

/** Who or what ended a tunnel: the server, an error, the viewer in the window, or LinTerm (e.g. a closed tab) */
type EndReason = 'server' | 'error' | 'viewer' | 'app'

const CONNECT_TIMEOUT_MS = 15_000
const TICKET_TTL_MS = 60_000

export function certFingerprint(der: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(der).digest('base64').replace(/=+$/, '')
}

/** Ziel „host:port“ bzw. „[v6]:port“ zerlegen. */
export function parseDestination(dest: string): { host: string; port: number } | null {
  const m = /^\[([^\]]+)\]:(\d+)$/.exec(dest) ?? /^([^:]+):(\d+)$/.exec(dest)
  if (!m) return null
  const port = Number(m[2])
  return port > 0 && port < 65536 ? { host: m[1]!, port } : null
}

export class RdpProxy {
  private server: WebSocketServer | null = null
  private port = 0
  private starting: Promise<number> | null = null
  private readonly tickets = new Map<string, RdpTicket & { expires: number }>()
  /** Offene Tunnel je Verbindung (zum Beenden beim Schließen des Tabs) */
  private readonly active = new Map<string, Set<() => void>>()

  constructor(
    private readonly log: Logger = logger('rdp'),
    private readonly openSocket?: OpenSocket
  ) {}

  /** Number of open tunnels (including those being set up) */
  get openCount(): number {
    let n = 0
    for (const set of this.active.values()) n += set.size
    return n
  }

  /** Startet den Proxy bei Bedarf und liefert den Port. */
  start(): Promise<number> {
    if (this.port) return Promise.resolve(this.port)
    if (this.starting) return this.starting
    this.starting = new Promise<number>((resolve, reject) => {
      const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, maxPayload: 64 * 1024 * 1024 })
      wss.on('listening', () => {
        this.server = wss
        this.port = (wss.address() as net.AddressInfo).port
        resolve(this.port)
      })
      wss.on('error', reject)
      wss.on('connection', (ws) => this.handle(ws))
    })
    return this.starting
  }

  /** Einmaliges Ticket für eine Verbindung ausstellen. */
  issue(ticket: RdpTicket): string {
    const token = randomBytes(32).toString('hex')
    this.tickets.set(token, { ...ticket, expires: Date.now() + TICKET_TTL_MS })
    return token
  }

  /** Alles zu einer Verbindung beenden (Tickets und offene Tunnel). */
  close(connId: string): void {
    for (const [token, t] of this.tickets) if (t.connId === connId) this.tickets.delete(token)
    for (const end of this.active.get(connId) ?? []) end()
    this.active.delete(connId)
  }

  stop(): void {
    for (const id of [...this.active.keys()]) this.close(id)
    this.server?.close()
    this.server = null
    this.port = 0
    this.starting = null
  }

  private handle(ws: WebSocket): void {
    let buf = Buffer.alloc(0)
    let started = false
    const fail = (code: number, message: string, details: Parameters<typeof encodeError>[1] = {}, ticket?: RdpTicket): void => {
      ticket?.onError?.(message)
      try {
        if (ws.readyState === ws.OPEN) ws.send(encodeError(code, details))
      } catch {
        /* egal */
      }
      ws.close()
    }
    const onFirst = (data: Buffer): void => {
      if (started) return
      buf = Buffer.concat([buf, data])
      let decoded
      try {
        decoded = decodeRequest(buf)
      } catch {
        return fail(GENERAL_ERROR, t('Invalid request to the RDP proxy.'))
      }
      if (!decoded) return // noch nicht vollständig
      started = true
      ws.off('message', onFirst)
      const { pdu } = decoded
      const ticket = pdu.proxyAuth ? this.tickets.get(pdu.proxyAuth) : undefined
      if (pdu.proxyAuth) this.tickets.delete(pdu.proxyAuth) // nur einmal gültig
      if (!ticket || ticket.expires < Date.now()) return fail(GENERAL_ERROR, t('RDP proxy: invalid ticket.'), { httpStatusCode: 401 })
      if (pdu.version !== RDCLEANPATH_VERSION) return fail(GENERAL_ERROR, t('RDP proxy: unsupported protocol version.'), {}, ticket)
      const dest = pdu.destination ? parseDestination(pdu.destination) : null
      if (!dest || dest.host.toLowerCase() !== ticket.host.toLowerCase() || dest.port !== ticket.port) {
        return fail(GENERAL_ERROR, t('RDP proxy: destination not allowed.'), { httpStatusCode: 403 }, ticket)
      }
      if (!pdu.x224ConnectionPdu) return fail(GENERAL_ERROR, t('RDP proxy: request without X.224 data.'), {}, ticket)
      void this.tunnel(ws, ticket, pdu.x224ConnectionPdu, pdu.preconnectionBlob, fail)
    }
    ws.on('message', onFirst)
    ws.on('error', () => undefined)
  }

  private async tunnel(
    ws: WebSocket,
    ticket: RdpTicket,
    x224Request: Buffer,
    preconnectionBlob: string | undefined,
    fail: (code: number, message: string, details?: Parameters<typeof encodeError>[1], ticket?: RdpTicket) => void
  ): Promise<void> {
    let tcp: net.Socket | null = null
    let secure: tls.TLSSocket | null = null
    let ended = false
    const cancelled = new AbortController()
    const startedAt = Date.now()
    let stage = 'connecting'
    let connectedAt = 0
    let lastDataAt = 0
    let bytesIn = 0
    let bytesOut = 0
    const reached = (name: string, fields: LogFields = {}): void => {
      stage = name
      this.log.debug('Connection stage', { connId: ticket.connId, stage, durationMs: Date.now() - startedAt, ...fields })
    }
    const end = (reason: EndReason, err?: unknown): void => {
      if (ended) return
      ended = true
      const now = Date.now()
      const cause = { connId: ticket.connId, reason, ...(err === undefined ? {} : errorFields(err)) }
      if (connectedAt) {
        // idleMs: time without data from the server, long if the connection was already dead before it ended
        this.log.info('Remote desktop tunnel ended', { ...cause, durationMs: now - connectedAt, idleMs: now - lastDataAt, bytesIn, bytesOut })
        ticket.onClose?.(err === undefined ? undefined : connectMessage(err as NodeJS.ErrnoException, ticket.host, ticket.port))
      } else {
        this.log.debug('Remote desktop connection was not established', { ...cause, stage, durationMs: now - startedAt })
      }
      cancelled.abort()
      secure?.destroy()
      tcp?.destroy()
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close()
      this.active.get(ticket.connId)?.delete(endByApp)
    }
    const endByApp = (): void => end('app')
    const set = this.active.get(ticket.connId) ?? new Set()
    set.add(endByApp)
    this.active.set(ticket.connId, set)
    ws.on('close', () => end('viewer'))
    const direct = (): Promise<net.Socket> =>
      new Promise((resolve, reject) => {
        const s = net.connect({ host: ticket.host, port: ticket.port })
        const timer = setTimeout(() => {
          s.destroy()
          reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))
        }, CONNECT_TIMEOUT_MS)
        s.once('connect', () => {
          clearTimeout(timer)
          resolve(s)
        })
        s.once('error', (e) => {
          clearTimeout(timer)
          reject(e)
        })
      })

    /** Steps 1 to 3. Returns null if the server refused the negotiation (already reported) or the tunnel was closed. */
    const open = async (rsaKeyExchange: boolean): Promise<{ x224Response: Buffer; serverAddr: string; secure: tls.TLSSocket } | null> => {
      // 1) TCP-Verbindung
      const sock = await (this.openSocket ? this.openSocket({ protocol: 'rdp', host: ticket.host, port: ticket.port }, cancelled.signal) : direct())
      tcp = sock
      if (ended) {
        sock.destroy()
        return null
      }
      reached('tcp', { address: sock.remoteAddress ?? null })

      // 2) X.224-Aushandlung durchreichen (optional mit Preconnection-Blob)
      if (preconnectionBlob) sock.write(preconnectionPdu(preconnectionBlob))
      sock.write(x224Request)
      const x224Response = await readTpkt(sock)
      const sel = selectedProtocol(x224Response)
      if ('failure' in sel) {
        fail(NEGOTIATION_ERROR, negotiationMessage(sel.failure), {}, ticket)
        return null
      }
      if (sel.protocol === 0) {
        fail(NEGOTIATION_ERROR, t('The server only supports legacy RDP encryption without TLS. Enable TLS or NLA on the server.'), {}, ticket)
        return null
      }

      reached('negotiated', { protocol: sel.protocol })

      // 3) TLS-Handshake (die eigentliche Prüfung erfolgt per Fingerprint, s. u.)
      const secureSock = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const t = tls.connect({
          socket: sock,
          rejectUnauthorized: false,
          servername: net.isIP(ticket.host) ? undefined : ticket.host,
          ...tlsOptions(rsaKeyExchange)
        })
        t.once('secureConnect', () => resolve(t))
        t.once('error', (e) => {
          t.destroy()
          sock.destroy()
          reject(e)
        })
      })
      secure = secureSock
      if (ended) {
        secureSock.destroy()
        return null
      }
      reached('tls', { protocol: secureSock.getProtocol(), cipher: secureSock.getCipher().name })
      return { x224Response, serverAddr: sock.remoteAddress ?? ticket.host, secure: secureSock }
    }

    try {
      let opened: Awaited<ReturnType<typeof open>>
      try {
        opened = await open(false)
      } catch (err) {
        if (ended || !isKeyUsageError(err)) throw err
        this.log.debug('Connecting again with RSA key exchange because of the key usage of the certificate', { connId: ticket.connId })
        // The certificate allows neither ECDHE nor TLS 1.3 (see tlsOptions): connect again with RSA key exchange.
        opened = await open(true).catch((retryErr: NodeJS.ErrnoException) => {
          if (typeof retryErr.code !== 'string' || !retryErr.code.startsWith('ERR_SSL_')) throw retryErr
          throw new Error(
            t(
              'The certificate of the server does not permit a supported TLS key exchange. Its key usage does not include “Digital Signature”, and the server does not offer RSA key exchange. Install a Remote Desktop certificate with the key usage “Digital Signature” on the server.'
            )
          )
        })
      }
      if (!opened) return
      const { x224Response, serverAddr, secure: sock } = opened
      const chain = certChain(sock)
      if (chain.length === 0) return fail(GENERAL_ERROR, t('The server did not send a TLS certificate.'), {}, ticket)
      const peer = sock.getPeerCertificate()
      const subject = typeof peer.subject?.CN === 'string' ? peer.subject.CN : ticket.host
      if (!(await ticket.verifyCertificate(certFingerprint(chain[0]!), subject))) {
        return fail(GENERAL_ERROR, t('Certificate was not accepted. Connection aborted.'), {}, ticket)
      }
      if (ended) return
      reached('certificate')

      // 4) Antwort an IronRDP, danach Daten tunneln
      ws.send(encodeResponse(x224Response, chain, serverAddr))
      connectedAt = lastDataAt = Date.now()
      ticket.onOpen?.()
      const filter = new ActivationFilter(({ infoType, notificationType }) =>
        this.log.info('The server sent sign-in information before the desktop was ready', {
          connId: ticket.connId,
          infoType,
          ...(notificationType === undefined ? {} : { notificationType: `0x${notificationType.toString(16).padStart(8, '0')}` })
        })
      )
      ws.on('message', (data: Buffer) => {
        bytesOut += data.length
        if (!sock.destroyed) sock.write(data)
      })
      sock.on('data', (d: Buffer) => {
        bytesIn += d.length
        lastDataAt = Date.now()
        if (ws.readyState !== ws.OPEN) return
        const pass = filter.push(d)
        if (pass.length) ws.send(pass)
        // Gegendruck: bei großem Puffer kurz pausieren
        if (ws.bufferedAmount > 8 * 1024 * 1024) {
          sock.pause()
          const wait = setInterval(() => {
            if (ws.readyState !== ws.OPEN || ws.bufferedAmount < 1024 * 1024) {
              clearInterval(wait)
              sock.resume()
            }
          }, 20)
        }
      })
      sock.on('close', () => {
        const rest = filter.flush()
        if (rest.length && ws.readyState === ws.OPEN) ws.send(rest)
        end('server')
      })
      sock.on('error', (err) => end('error', err))
    } catch (err) {
      const e = err as NodeJS.ErrnoException
      fail(GENERAL_ERROR, connectMessage(e, ticket.host, ticket.port), wsaCode(e.code), ticket)
      end('error', err)
    }
  }
}

/** Ein TPKT-Paket (X.224-Antwort) vom Socket lesen. */
function readTpkt(sock: net.Socket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    const timer = setTimeout(() => done(new Error(t('Timed out during RDP negotiation.'))), CONNECT_TIMEOUT_MS)
    const onData = (d: Buffer): void => {
      buf = Buffer.concat([buf, d])
      try {
        const len = tpktLength(buf)
        if (len !== null && buf.length >= len) {
          // Überzählige Bytes dürfen hier nicht anfallen (der Server wartet auf TLS)
          done(null, buf.subarray(0, len))
        }
      } catch (err) {
        done(err as Error)
      }
    }
    const onEnd = (): void => done(new Error(t('The server closed the connection during negotiation.')))
    function done(err: Error | null, value?: Buffer): void {
      clearTimeout(timer)
      sock.off('data', onData)
      sock.off('end', onEnd)
      sock.off('error', onErr)
      sock.pause()
      if (err) reject(err)
      else resolve(value!)
    }
    const onErr = (e: Error): void => done(e)
    sock.on('data', onData)
    sock.once('end', onEnd)
    sock.once('error', onErr)
  })
}

/**
 * TLS options for the handshake with the RDP server.
 *
 * Windows creates its self-signed Remote Desktop certificates with the key usage "Key Encipherment,
 * Data Encipherment" but without "Digital Signature". Electron's TLS library (BoringSSL) enforces the key
 * usage and rejects such certificates for ECDHE key exchange and for TLS 1.3, which both need a signature
 * (error KEY_USAGE_BIT_INCORRECT). Clients that do not enforce it, such as the Windows Remote Desktop client,
 * connect anyway. With `rsaKeyExchange`, only TLS 1.2 cipher suites with RSA key exchange are offered, which
 * these certificates allow. They have no forward secrecy, so they are only used when the normal handshake failed
 * for this reason. The server is authenticated the same way in both cases: by the certificate fingerprint.
 */
export function tlsOptions(rsaKeyExchange: boolean): tls.ConnectionOptions {
  if (!rsaKeyExchange) return { minVersion: 'TLSv1.2' }
  return { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: RSA_KEY_EXCHANGE_CIPHERS }
}

/** TLS 1.2 cipher suites with RSA key exchange, strongest first (OpenSSL names, also understood by BoringSSL). */
const RSA_KEY_EXCHANGE_CIPHERS = 'AES256-GCM-SHA384:AES128-GCM-SHA256:AES256-SHA:AES128-SHA'

/** The server certificate's key usage does not allow the negotiated key exchange (see tlsOptions). */
export function isKeyUsageError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null
  return e?.code === 'ERR_SSL_KEY_USAGE_BIT_INCORRECT' || (typeof e?.message === 'string' && e.message.includes('KEY_USAGE_BIT_INCORRECT'))
}

/** Zertifikatskette (DER) vom Server, Blatt-Zertifikat zuerst. */
function certChain(sock: tls.TLSSocket): Buffer[] {
  const out: Buffer[] = []
  const seen = new Set<string>()
  let cert = sock.getPeerCertificate(true) as tls.DetailedPeerCertificate | undefined
  while (cert && cert.raw && !seen.has(cert.fingerprint256)) {
    seen.add(cert.fingerprint256)
    out.push(Buffer.from(cert.raw))
    cert = cert.issuerCertificate
  }
  return out
}

/** RDP Preconnection PDU v2 (für Hyper-V-Konsolen u. ä.). */
function preconnectionPdu(blob: string): Buffer {
  const text = Buffer.from(blob + '\0', 'utf16le')
  const size = 16 + 2 + text.length
  const b = Buffer.alloc(size)
  b.writeUInt32LE(size, 0) // cbSize
  b.writeUInt32LE(0, 4) // flags
  b.writeUInt32LE(2, 8) // version
  b.writeUInt32LE(0, 12) // id
  b.writeUInt16LE(blob.length + 1, 16) // cchPCB
  text.copy(b, 18)
  return b
}

function negotiationMessage(code: number): string {
  switch (code) {
    case 1:
      return t('The server requires TLS, which could not be negotiated.')
    case 2:
      return t('The server requires network level authentication (NLA/CredSSP), which could not be negotiated.')
    case 5:
      // Only happens if the client did not offer CredSSP, i.e. with sign-in on the logon screen of the server
      return t(
        'The server requires network level authentication (NLA). Sign-in on the logon screen of the server is only possible if the server allows connections without NLA. Select “Password” under “Login” in the session settings, or allow connections without NLA on the server.'
      )
    case 3:
      return t('The server has no valid certificate for TLS.')
    case 4:
      return t('The server does not support the offered security protocols.')
    default:
      return t('RDP negotiation refused (code {code}).', { code })
  }
}

function connectMessage(e: NodeJS.ErrnoException, host: string, port: number): string {
  const where = `${host}${port !== 3389 ? ':' + port : ''}`
  switch (e.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return t('Host “{host}” was not found.', { host })
    case 'ECONNREFUSED':
      return t('Connection to {where} was refused. Verify that Remote Desktop is enabled on port {port}.', { where, port })
    case 'ETIMEDOUT':
      return t('Timed out connecting to {where}.', { where })
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return t('{where} is not reachable.', { where })
    case 'ECONNRESET':
      return t('The connection was reset by the server.')
  }
  // TLS errors carry the library's internal error text in the message; show only the reason
  if (typeof e.code === 'string' && e.code.startsWith('ERR_SSL_')) {
    return t('The TLS handshake with {where} failed ({reason}). Verify the TLS configuration of the Remote Desktop server.', {
      where,
      reason: e.code.slice('ERR_SSL_'.length)
    })
  }
  // Other errors of the system carry only an English text with the name of the system call
  if (e.syscall && e.code) return t('The connection to {where} failed ({reason}).', { where, reason: e.code })
  return e.message
}

/** Windows-Socket-Fehlercodes für IronRDPs Fehleranzeige. */
function wsaCode(code?: string): { wsaLastError?: number } {
  const map: Record<string, number> = { ECONNREFUSED: 10061, ETIMEDOUT: 10060, EHOSTUNREACH: 10065, ENETUNREACH: 10051, ECONNRESET: 10054, ENOTFOUND: 11001 }
  return code && map[code] ? { wsaLastError: map[code] } : {}
}
