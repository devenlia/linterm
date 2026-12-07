/**
 * Nachgebildeter RDP-Server (nur der Anfang): nimmt die X.224-Anfrage an,
 * wählt ein Sicherheitsprotokoll, macht echtes TLS (selbstsigniert) und
 * zeichnet alles auf, was der Client danach schickt.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'

/**
 * `keyUsage` sets the certificate's key usage extension, e.g. `keyEncipherment,dataEncipherment`
 * like the self-signed certificates Windows creates for Remote Desktop.
 */
export function selfSignedCert(cn = 'testrdp', opts: { keyUsage?: string } = {}): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'linterm-cert-'))
  try {
    const ext = opts.keyUsage ? ['-addext', `keyUsage=${opts.keyUsage}`, '-addext', 'extendedKeyUsage=serverAuth'] : []
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${cn}`, ...ext, '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' })
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function startFakeRdp(opts: {
  protocol: number
  key: string
  cert: string
  tlsMaxVersion?: tls.SecureVersion
  /** TLS 1.2 cipher suites the server accepts (OpenSSL names) */
  tlsCiphers?: string
  /** Answers the first message after TLS (with NLA: the CredSSP request) */
  replyAfterTls?: Buffer
}): Promise<{
  port: number
  x224Requests: Buffer[]
  afterTls: () => Buffer
  close(): Promise<void>
}> {
  const x224Requests: Buffer[] = []
  let afterTls = Buffer.alloc(0)
  const sockets = new Set<net.Socket>()
  const srv = net.createServer((sock) => {
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
    sock.on('error', () => undefined)
    sock.once('data', (d: Buffer) => {
      x224Requests.push(d)
      const cc = Buffer.from('030000130ed000001234000208000000000000', 'hex')
      cc.writeUInt32LE(opts.protocol, 15)
      sock.write(cc)
      const secureContext = tls.createSecureContext({ key: opts.key, cert: opts.cert, maxVersion: opts.tlsMaxVersion, ciphers: opts.tlsCiphers })
      const t = new tls.TLSSocket(sock, { isServer: true, secureContext })
      t.on('data', (data: Buffer) => {
        if (opts.replyAfterTls && afterTls.length === 0) t.write(opts.replyAfterTls)
        afterTls = Buffer.concat([afterTls, data])
      })
      t.on('error', () => undefined)
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return {
    port: (srv.address() as net.AddressInfo).port,
    x224Requests,
    afterTls: () => afterTls,
    close: () =>
      new Promise((r) => {
        for (const s of sockets) s.destroy()
        srv.close(() => r())
      })
  }
}
