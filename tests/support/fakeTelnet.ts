import net from 'node:net'

const [IAC, DO, WILL, SB, SE] = [255, 253, 251, 250, 240] as const

export interface FakeTelnet {
  port: number
  /** Everything the client sent, with the protocol */
  received: () => Buffer
  /** Reported window size, e.g. "80x24" */
  size: () => string
  send(data: string | Buffer): void
  dropConnections(): void
  close(): Promise<void>
}

/** Switch with a login over Telnet; `raw`: answers without the protocol */
export async function startFakeTelnet(raw = false): Promise<FakeTelnet> {
  const sockets = new Set<net.Socket>()
  let received = Buffer.alloc(0)
  let size = ''
  const server = net.createServer((sock) => {
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
    sock.on('error', () => undefined)
    // Echo and suppress go ahead by the server; window size and terminal type of the client
    if (!raw) sock.write(Buffer.from([IAC, WILL, 1, IAC, WILL, 3, IAC, DO, 31, IAC, DO, 24, IAC, SB, 24, 1, IAC, SE]))
    sock.write('switch login: ')
    sock.on('data', (d: Buffer) => {
      received = Buffer.concat([received, d])
      const at = d.indexOf(Buffer.from([IAC, SB, 31]))
      if (at >= 0) size = `${d.readUInt16BE(at + 3)}x${d.readUInt16BE(at + 5)}`
      // Only text is sent back
      if (!d.includes(IAC)) sock.write(d.toString('latin1').replace(/\r\0?/g, '\r\nswitch> '))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    port: (server.address() as net.AddressInfo).port,
    received: () => received,
    size: () => size,
    send: (data) => sockets.forEach((s) => s.write(data)),
    dropConnections: () => sockets.forEach((s) => s.destroy()),
    close: () =>
      new Promise((r) => {
        sockets.forEach((s) => s.destroy())
        server.close(() => r())
      })
  }
}
