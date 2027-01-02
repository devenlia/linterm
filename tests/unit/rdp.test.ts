import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import {
  decodeRequest,
  decodeResponse,
  encodeError,
  encodeRequest,
  encodeResponse,
  RDCLEANPATH_VERSION,
  selectedProtocol
} from '../../src/main/rdp/rdcleanpath'
import { certFingerprint, isKeyUsageError, parseDestination, RdpProxy, tlsOptions } from '../../src/main/rdp/RdpProxy'
import { recordingLogger } from '../support/logger'
import { demandActive, saveSessionInfo } from '../support/rdpPdus'
import { onPath } from '../support/platform'

/* X.224 Connection Request / Confirm (wie von RDP-Clients/-Servern gesendet) */
const x224Request = Buffer.from('030000130ee000000000000100080003000000', 'hex')
const x224Confirm = (protocol: number): Buffer => {
  const b = Buffer.from('030000130ed000001234000208000000000000', 'hex')
  b.writeUInt32LE(protocol, 15)
  return b
}

describe('RDCleanPath-Kodierung', () => {
  it('liest Anfragen (EXPLICIT und IMPLICIT getaggt)', () => {
    const req = encodeRequest({ version: RDCLEANPATH_VERSION, destination: 'win:3389', proxyAuth: 'tok', x224ConnectionPdu: x224Request })
    const d = decodeRequest(req)!
    expect(d.size).toBe(req.length)
    expect(d.pdu).toEqual({ version: 3390, destination: 'win:3389', proxyAuth: 'tok', x224ConnectionPdu: x224Request })
    // IMPLICIT-Variante: [2] primitiv mit Rohwert
    const implicit = Buffer.concat([Buffer.from([0x30, 0x0a]), Buffer.from([0xa0, 0x04, 0x02, 0x02, 0x0d, 0x3e]), Buffer.from([0x82, 0x02]), Buffer.from('ab')])
    expect(decodeRequest(implicit)!.pdu).toEqual({ version: 3390, destination: 'ab' })
  })

  it('erkennt unvollständige Daten', () => {
    const req = encodeRequest({ version: RDCLEANPATH_VERSION, destination: 'x:1', x224ConnectionPdu: Buffer.alloc(300, 1) })
    expect(decodeRequest(req.subarray(0, 50))).toBeNull()
    expect(decodeRequest(req)).not.toBeNull()
  })

  it('kodiert Antworten und Fehler', () => {
    const r = decodeResponse(encodeResponse(x224Confirm(2), [Buffer.from('cert1'), Buffer.from('cert2')], '10.0.0.5'))
    expect(r.version).toBe(3390)
    expect(r.x224).toEqual(x224Confirm(2))
    expect(r.certChain.map(String)).toEqual(['cert1', 'cert2'])
    expect(r.serverAddr).toBe('10.0.0.5')
    expect(decodeResponse(encodeError(1, { wsaLastError: 10061 })).errorCode).toBe(1)
  })

  it('liest das gewählte Sicherheitsprotokoll', () => {
    expect(selectedProtocol(x224Confirm(2))).toEqual({ protocol: 2 })
    const fail = x224Confirm(5)
    fail[11] = 0x03
    expect(selectedProtocol(fail)).toEqual({ failure: 5 })
  })

  it('zerlegt Ziele', () => {
    expect(parseDestination('win.example:3389')).toEqual({ host: 'win.example', port: 3389 })
    expect(parseDestination('[fe80::1]:3390')).toEqual({ host: 'fe80::1', port: 3390 })
    expect(parseDestination('ohne-port')).toBeNull()
  })

  it('recognizes TLS errors caused by the key usage of the server certificate', () => {
    expect(isKeyUsageError(Object.assign(new Error('x'), { code: 'ERR_SSL_KEY_USAGE_BIT_INCORRECT' }))).toBe(true)
    expect(isKeyUsageError(new Error('1:error:1000012e:SSL routines:OPENSSL_internal:KEY_USAGE_BIT_INCORRECT:ssl_cert.cc:403:'))).toBe(true)
    expect(isKeyUsageError(Object.assign(new Error('x'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER' }))).toBe(false)
    expect(isKeyUsageError(null)).toBe(false)
  })
})

/* ------------------------------------------------------------------ */
/* Proxy gegen einen nachgebildeten RDP-Server (X.224 + echtes TLS)    */
/* ------------------------------------------------------------------ */

const hasOpenssl = onPath('openssl')
let key = ''
let cert = ''
let dir = ''
beforeAll(() => {
  if (!hasOpenssl) return
  dir = mkdtempSync(join(tmpdir(), 'linterm-rdpcert-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=testrdp', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' })
  key = readFileSync(join(dir, 'k.pem'), 'utf8')
  cert = readFileSync(join(dir, 'c.pem'), 'utf8')
  return () => rmSync(dir, { recursive: true, force: true })
})

/**
 * Nimmt X.224 an, antwortet mit „TLS/NLA gewählt“, macht TLS und spiegelt danach alle Daten.
 * `notTls`: answers the TLS handshake with plain data.
 */
function fakeRdpServer(protocol = 2, notTls = false): Promise<{ port: number; close(): void; received: () => Buffer }> {
  let received = Buffer.alloc(0)
  return new Promise((resolve) => {
    const srv = net.createServer((sock) => {
      sock.once('data', (d: Buffer) => {
        expect(d.equals(x224Request)).toBe(true)
        sock.write(x224Confirm(protocol))
        if (protocol === 0) return
        if (notTls) return void sock.once('data', () => sock.end('HTTP/1.1 400 Bad Request\r\n\r\n')) // answers the TLS ClientHello
        const t = new tls.TLSSocket(sock, { isServer: true, key, cert })
        t.on('data', (data: Buffer) => {
          received = Buffer.concat([received, data])
          t.write(Buffer.concat([Buffer.from('ECHO:'), data]))
        })
        t.on('error', () => undefined)
      })
      sock.on('error', () => undefined)
    })
    srv.listen(0, '127.0.0.1', () =>
      resolve({ port: (srv.address() as net.AddressInfo).port, close: () => srv.close(), received: () => received })
    )
  })
}

function wsMessages(ws: WebSocket): () => Promise<Buffer> {
  const queue: Buffer[] = []
  const waiters: ((b: Buffer) => void)[] = []
  ws.on('message', (d: Buffer) => {
    const w = waiters.shift()
    if (w) w(d)
    else queue.push(d)
  })
  return () => new Promise((res) => (queue.length ? res(queue.shift()!) : waiters.push(res)))
}

describe.skipIf(!hasOpenssl)('RDP-Proxy', () => {
  let proxy: RdpProxy
  afterEach(() => proxy?.stop())

  async function open(ticket: Parameters<RdpProxy['issue']>[0], dest: string, token?: string) {
    proxy = proxy ?? new RdpProxy()
    const port = await proxy.start()
    const t = token ?? proxy.issue(ticket)
    const ws = new WebSocket(`ws://127.0.0.1:${port}`)
    await new Promise((r) => ws.once('open', r))
    const next = wsMessages(ws)
    ws.send(encodeRequest({ version: RDCLEANPATH_VERSION, destination: dest, proxyAuth: t, x224ConnectionPdu: x224Request }))
    return { ws, next, token: t }
  }

  it('baut den Tunnel auf: X.224, TLS, Zertifikat, danach Daten in beide Richtungen', async () => {
    proxy = new RdpProxy()
    const server = await fakeRdpServer()
    const seen: string[] = []
    const { ws, next } = await open(
      { connId: 'c1', host: '127.0.0.1', port: server.port, verifyCertificate: async (fp, subject) => (seen.push(`${subject} ${fp}`), true) },
      `127.0.0.1:${server.port}`
    )
    const resp = decodeResponse(await next())
    expect(resp.errorCode).toBeUndefined()
    expect(resp.x224).toEqual(x224Confirm(2))
    expect(resp.certChain.length).toBe(1)
    expect(seen[0]).toBe(`testrdp ${certFingerprint(resp.certChain[0]!)}`)
    expect(resp.serverAddr).toBe('127.0.0.1')
    ws.send(Buffer.from('hallo'))
    expect((await next()).toString()).toBe('ECHO:hallo')
    expect(server.received().toString()).toBe('hallo')
    ws.close()
    server.close()
  })

  it('leaves out Save Session Info that arrives before the desktop is ready, and logs it', async () => {
    const rec = recordingLogger()
    proxy = new RdpProxy(rec.log)
    const srv = net.createServer((sock) => {
      sock.on('error', () => undefined)
      sock.once('data', () => {
        sock.write(x224Confirm(1))
        const s = new tls.TLSSocket(sock, { isServer: true, key, cert })
        s.on('error', () => undefined)
        s.on('data', () => s.write(Buffer.concat([saveSessionInfo(0xfffffffe), demandActive])))
      })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as net.AddressInfo).port
    try {
      const { ws, next } = await open({ connId: 'c1', host: '127.0.0.1', port, verifyCertificate: async () => true }, `127.0.0.1:${port}`)
      await next()
      ws.send(Buffer.from('x'))
      expect(await next()).toEqual(demandActive)
      expect(rec.entries.find((e) => e.level === 'info')?.data).toEqual({ connId: 'c1', infoType: 3, notificationType: '0xfffffffe' })
      ws.close()
    } finally {
      srv.close()
    }
  })

  it('reports the start and one end of an open connection, but not of a refused one', async () => {
    proxy = new RdpProxy()
    const server = await fakeRdpServer()
    const seen: string[] = []
    const ticket = { connId: 'c1', host: '127.0.0.1', port: server.port, onOpen: () => seen.push('open'), onClose: () => seen.push('close') }
    const refused = await open({ ...ticket, verifyCertificate: async () => false }, `127.0.0.1:${server.port}`)
    await refused.next()
    expect(seen).toEqual([])
    const { ws, next } = await open({ ...ticket, verifyCertificate: async () => true }, `127.0.0.1:${server.port}`)
    await next()
    expect(seen).toEqual(['open'])
    ws.close()
    await expect.poll(() => seen).toEqual(['open', 'close'])
    proxy.close('c1')
    expect(seen).toHaveLength(2)
    server.close()
  })

  it('uses another way to the server if one is provided', async () => {
    const server = await fakeRdpServer()
    const targets: unknown[] = []
    proxy = new RdpProxy(undefined, (target) => {
      targets.push(target)
      return new Promise((resolve) => {
        const s = net.connect(server.port, '127.0.0.1', () => resolve(s))
      })
    })
    const { ws, next } = await open({ connId: 'c1', host: 'behind.gateway.invalid', port: 3389, verifyCertificate: async () => true }, 'behind.gateway.invalid:3389')
    expect(decodeResponse(await next()).errorCode).toBeUndefined()
    ws.send(Buffer.from('hallo'))
    expect((await next()).toString()).toBe('ECHO:hallo')
    expect(targets).toEqual([{ protocol: 'rdp', host: 'behind.gateway.invalid', port: 3389 }])
    ws.close()
    server.close()
  })

  it('lehnt falsche Tickets, fremde Ziele und abgelehnte Zertifikate ab', async () => {
    proxy = new RdpProxy()
    const server = await fakeRdpServer()
    const ticket = { connId: 'c1', host: '127.0.0.1', port: server.port, verifyCertificate: async () => true }
    const bad = await open(ticket, `127.0.0.1:${server.port}`, 'falsch')
    expect(decodeResponse(await bad.next()).errorCode).toBe(1)

    const other = await open(ticket, `127.0.0.1:${server.port + 1}`)
    expect(decodeResponse(await other.next()).errorCode).toBe(1)
    // Ticket war einmalig → zweiter Versuch mit demselben Ticket scheitert
    const reuse = await open(ticket, `127.0.0.1:${server.port}`, other.token)
    expect(decodeResponse(await reuse.next()).errorCode).toBe(1)

    const errors: string[] = []
    const rejected = await open({ ...ticket, verifyCertificate: async () => false, onError: (m) => errors.push(m) }, `127.0.0.1:${server.port}`)
    expect(decodeResponse(await rejected.next()).errorCode).toBe(1)
    expect(errors[0]).toContain('Certificate was not accepted')
    server.close()
  })

  it('meldet nicht erreichbare Server und alte RDP-Verschlüsselung verständlich', async () => {
    proxy = new RdpProxy()
    const errors: string[] = []
    const refused = await open({ connId: 'c1', host: '127.0.0.1', port: 1, verifyCertificate: async () => true, onError: (m) => errors.push(m) }, '127.0.0.1:1')
    expect(decodeResponse(await refused.next()).errorCode).toBe(1)
    expect(errors[0]).toContain('refused')

    const legacy = await fakeRdpServer(0)
    const old = await open({ connId: 'c2', host: '127.0.0.1', port: legacy.port, verifyCertificate: async () => true, onError: (m) => errors.push(m) }, `127.0.0.1:${legacy.port}`)
    expect(decodeResponse(await old.next()).errorCode).toBe(2)
    expect(errors[1]).toContain('legacy RDP encryption')
    legacy.close()
  })

  it('reports TLS errors without the internal error text of the TLS library', async () => {
    proxy = new RdpProxy()
    const server = await fakeRdpServer(2, true)
    const errors: string[] = []
    const { next } = await open({ connId: 'c1', host: '127.0.0.1', port: server.port, verifyCertificate: async () => true, onError: (m) => errors.push(m) }, `127.0.0.1:${server.port}`)
    expect(decodeResponse(await next()).errorCode).toBe(1)
    expect(errors[0]).toMatch(/^The TLS handshake with 127\.0\.0\.1:\d+ failed \([A-Z_]+\)\. Verify the TLS configuration of the Remote Desktop server\.$/)
    server.close()
  })

  it('offers only TLS 1.2 with RSA key exchange for certificates without the digital signature key usage', async () => {
    const srv = tls.createServer({ key, cert }, (s) => s.end())
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    try {
      for (const [rsa, kx] of [[false, /^ECDHE|^TLS_/], [true, /^AES(128|256)-/]] as const) {
        const s = tls.connect({ host: '127.0.0.1', port: (srv.address() as net.AddressInfo).port, rejectUnauthorized: false, ...tlsOptions(rsa) })
        await new Promise((r) => s.once('secureConnect', r))
        expect(s.getCipher().name).toMatch(kx)
        if (rsa) expect(s.getProtocol()).toBe('TLSv1.2')
        s.destroy()
      }
    } finally {
      srv.close()
    }
  })

  it('beendet offene Tunnel beim Schließen des Tabs', async () => {
    proxy = new RdpProxy()
    const server = await fakeRdpServer()
    const { ws, next } = await open({ connId: 'tab-x', host: '127.0.0.1', port: server.port, verifyCertificate: async () => true }, `127.0.0.1:${server.port}`)
    await next()
    const closed = new Promise((r) => ws.once('close', r))
    proxy.close('tab-x')
    await closed
    server.close()
  })

  it('logs who or what ended a tunnel, with duration and amount of data', async () => {
    const rec = recordingLogger()
    const ended = () => rec.entries.filter((e) => e.msg === 'Remote desktop tunnel ended').map((e) => e.data!)
    proxy = new RdpProxy(rec.log)
    let mode: 'end' | 'reset' | 'keep' = 'keep'
    const srv = net.createServer((sock) => {
      sock.on('error', () => undefined)
      sock.once('data', () => {
        sock.write(x224Confirm(2))
        const s = new tls.TLSSocket(sock, { isServer: true, key, cert })
        s.on('error', () => undefined)
        s.on('data', () => {
          if (mode === 'end') s.end('bye')
          else if (mode === 'reset') sock.resetAndDestroy()
        })
      })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as net.AddressInfo).port
    const connect = async (connId: string) => {
      const c = await open({ connId, host: '127.0.0.1', port, verifyCertificate: async () => true }, `127.0.0.1:${port}`)
      expect(decodeResponse(await c.next()).errorCode).toBeUndefined()
      return c.ws
    }
    try {
      mode = 'end'
      ;(await connect('by-server')).send(Buffer.from('hello'))
      await vi.waitFor(() => expect(ended()).toHaveLength(1))
      expect(ended()[0]).toMatchObject({ connId: 'by-server', reason: 'server', bytesOut: 5, bytesIn: 3 })
      expect(ended()[0]!.durationMs).toBeGreaterThanOrEqual(0)
      expect(ended()[0]!.idleMs).toBeGreaterThanOrEqual(0)

      mode = 'reset'
      ;(await connect('reset')).send(Buffer.from('x'))
      await vi.waitFor(() => expect(ended()).toHaveLength(2))
      expect(ended()[1]).toMatchObject({ connId: 'reset', reason: 'error', code: 'ECONNRESET' })

      mode = 'keep'
      ;(await connect('viewer')).close()
      await vi.waitFor(() => expect(ended()).toHaveLength(3))
      expect(ended()[2]).toMatchObject({ connId: 'viewer', reason: 'viewer' })

      await connect('app')
      expect(proxy.openCount).toBe(1)
      proxy.close('app')
      expect(ended()[3]).toMatchObject({ connId: 'app', reason: 'app' })
      expect(proxy.openCount).toBe(0)

      const stages = rec.entries.filter((e) => e.msg === 'Connection stage' && e.data!.connId === 'app')
      expect(stages.map((e) => [e.level, e.data!.stage])).toEqual(['tcp', 'negotiated', 'tls', 'certificate'].map((x) => ['debug', x]))
    } finally {
      srv.close()
    }
  })

  it('logs the cause and the step when a connection cannot be established', async () => {
    const rec = recordingLogger()
    proxy = new RdpProxy(rec.log)
    const { next } = await open({ connId: 'c1', host: '127.0.0.1', port: 1, verifyCertificate: async () => true }, '127.0.0.1:1')
    await next()
    expect(rec.entries).toMatchObject([{ level: 'debug', msg: 'Remote desktop connection was not established', data: { connId: 'c1', reason: 'error', stage: 'connecting', code: 'ECONNREFUSED' } }])
  })

  it('explains that the server requires NLA when connecting without CredSSP', async () => {
    proxy = new RdpProxy()
    const errors: string[] = []
    // RDP_NEG_FAILURE with HYBRID_REQUIRED_BY_SERVER: the client offered TLS only (sign-in on the logon screen of the server)
    const srv = net.createServer((sock) => {
      sock.on('error', () => undefined)
      sock.once('data', () => {
        const failure = x224Confirm(5)
        failure[11] = 0x03
        sock.write(failure)
      })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as net.AddressInfo).port
    const { next } = await open({ connId: 'c1', host: '127.0.0.1', port, verifyCertificate: async () => true, onError: (m) => errors.push(m) }, `127.0.0.1:${port}`)
    expect(decodeResponse(await next()).errorCode).toBe(2)
    expect(errors[0]).toContain('allows connections without NLA')
    expect(errors[0]).toContain('Select “Password” under “Login” in the session settings')
    srv.close()
  })
})
