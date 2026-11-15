/**
 * SSH-Agent, der Schlüssel auflistet, aber jede Signatur verweigert
 * (so verhält sich z. B. ein gesperrter GNOME-Schlüsselbund).
 */
import net from 'node:net'
import { utils, type ParsedKey } from 'ssh2'

function str(buf: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(buf.length)
  return Buffer.concat([len, buf])
}

function frame(payload: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(payload.length)
  return Buffer.concat([len, payload])
}

export async function startRefusingAgent(socketPath: string, publicKey: string): Promise<{ close(): Promise<void>; signRequests: () => number }> {
  const key = utils.parseKey(publicKey) as ParsedKey
  let signs = 0
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0)
    sock.on('error', () => undefined)
    sock.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0)
        if (buf.length < 4 + len) break
        const type = buf[4]
        buf = buf.subarray(4 + len)
        if (type === 11) {
          // IDENTITIES_ANSWER
          const n = Buffer.alloc(4)
          n.writeUInt32BE(1)
          sock.write(frame(Buffer.concat([Buffer.from([12]), n, str(key.getPublicSSH()), str(Buffer.from(key.comment || 'gesperrt'))])))
        } else {
          if (type === 13) signs++
          sock.write(frame(Buffer.from([5]))) // FAILURE
        }
      }
    })
  })
  await new Promise<void>((res) => server.listen(socketPath, res))
  return {
    signRequests: () => signs,
    close: () => new Promise((res) => server.close(() => res()))
  }
}
