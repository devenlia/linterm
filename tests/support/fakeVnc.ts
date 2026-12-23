import { createCipheriv, createDecipheriv, createHash, getDiffieHellman, randomBytes } from 'node:crypto'
import net from 'node:net'

/** Minimal VNC server (RFB protocol): login, one gray picture with a colored square, and a record of the input */
export interface FakeVncOptions {
  version?: string
  /** Security types that are offered: 1 none, 2 password, 30 macOS account */
  types?: number[]
  password?: string
  username?: string
  width?: number
  height?: number
  /** Time until the server answers after the login, in milliseconds */
  initDelay?: number
  /** Refuse the connection with this text */
  refuse?: string
}

export interface FakeVnc {
  port: number
  /** Number of logins with a wrong password */
  failedLogins: () => number
  connections: () => number
  /** Key presses (X11 key symbols) */
  keys: number[]
  /** Clicks (button mask and position) */
  pointer: { buttons: number; x: number; y: number }[]
  clipboard: string[]
  /** Puts text on the clipboard of the server */
  sendClipboard(text: string): void
  dropConnections(): void
  close(): Promise<void>
}

function reverse(byte: number): number {
  return Number.parseInt(byte.toString(2).padStart(8, '0').split('').reverse().join(''), 2)
}

/** Independent of the code under test: DES through its two-key triple DES form */
function desResponse(password: string, challenge: Buffer): Buffer {
  const key = Buffer.from([...Buffer.from(password.padEnd(8, '\0').slice(0, 8), 'latin1')].map(reverse))
  const c = createCipheriv('des-ede', Buffer.concat([key, key]), null)
  c.setAutoPadding(false)
  return Buffer.concat([c.update(challenge), c.final()])
}

export async function startFakeVnc(o: FakeVncOptions = {}): Promise<FakeVnc> {
  const { version = '003.008', types = [2], password = 'secret', username = 'alice', width = 640, height = 400 } = o
  const minor = Number(version.slice(4))
  const sockets = new Set<net.Socket>()
  let failed = 0
  let count = 0
  const keys: number[] = []
  const pointer: FakeVnc['pointer'] = []
  const clipboard: string[] = []

  const text = (s: string): Buffer => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(Buffer.byteLength(s))
    return Buffer.concat([head, Buffer.from(s)])
  }

  const serve = async (sock: net.Socket): Promise<void> => {
    let buf = Buffer.alloc(0)
    let wake: (() => void) | null = null
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      wake?.()
    })
    const read = async (n: number): Promise<Buffer> => {
      while (buf.length < n) await new Promise<void>((r) => (wake = r))
      const out = buf.subarray(0, n)
      buf = buf.subarray(n)
      return out
    }
    sock.write(`RFB ${version}\n`)
    await read(12)
    if (o.refuse) return void sock.end(Buffer.concat([Buffer.from([0]), text(o.refuse)]))
    let type: number
    if (minor === 3) {
      type = types[0]!
      sock.write(Buffer.from([0, 0, 0, type]))
    } else {
      sock.write(Buffer.from([types.length, ...types]))
      type = (await read(1))[0]!
    }
    let ok = true
    if (type === 2) {
      const challenge = randomBytes(16)
      sock.write(challenge)
      ok = (await read(16)).equals(desResponse(password, challenge))
    } else if (type === 30) {
      const dh = getDiffieHellman('modp14') // 2048 bits
      const serverKey = dh.generateKeys()
      const size = dh.getPrime().length
      const pad = (b: Buffer): Buffer => Buffer.concat([Buffer.alloc(size - b.length), b])
      sock.write(Buffer.concat([Buffer.from([0, dh.getGenerator().at(-1)!, size >> 8, size & 255]), dh.getPrime(), pad(serverKey)]))
      const answer = await read(128 + size)
      const shared = pad(dh.computeSecret(answer.subarray(128)))
      const d = createDecipheriv('aes-128-ecb', createHash('md5').update(shared).digest(), null)
      d.setAutoPadding(false)
      const plain = Buffer.concat([d.update(answer.subarray(0, 128)), d.final()])
      const field = (at: number): string => plain.subarray(at, plain.indexOf(0, at)).toString()
      ok = field(0) === username && field(64) === password
    }
    if (!ok) {
      failed++
      return void sock.end(Buffer.concat([Buffer.from([0, 0, 0, 1]), minor >= 8 ? text('Authentication failed') : Buffer.alloc(0)]))
    }
    if (type !== 1 || minor >= 8) sock.write(Buffer.alloc(4))
    await read(1) // ClientInit
    if (o.initDelay) await new Promise((r) => setTimeout(r, o.initDelay))
    const init = Buffer.alloc(20)
    init.writeUInt16BE(width, 0)
    init.writeUInt16BE(height, 2)
    // 32 bits per pixel, depth 24, little endian, true color, 255 each, shifts 16/8/0
    Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0]).copy(init, 4)
    sock.write(Buffer.concat([init, text('Test desktop')]))
    let shifts = [16, 8, 0]
    let sent = false
    for (;;) {
      const message = (await read(1))[0]
      if (message === 0) {
        const f = await read(19)
        shifts = [f[13]!, f[14]!, f[15]!]
      } else if (message === 2) {
        const head = await read(3)
        await read(head.readUInt16BE(1) * 4)
      } else if (message === 3) {
        await read(9)
        if (sent) continue
        sent = true
        const pixels = Buffer.alloc(width * height * 4)
        const color = (r: number, g: number, b: number): number => ((r << shifts[0]!) | (g << shifts[1]!) | (b << shifts[2]!)) >>> 0
        const back = color(70, 80, 100)
        const square = color(230, 120, 40)
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++)
            pixels.writeUInt32LE(x > width / 4 && x < width / 2 && y > height / 4 && y < height / 2 ? square : back, (y * width + x) * 4)
        const head = Buffer.alloc(16)
        head.writeUInt16BE(1, 2) // one rectangle, raw
        head.writeUInt16BE(width, 8)
        head.writeUInt16BE(height, 10)
        sock.write(Buffer.concat([head, pixels]))
      } else if (message === 4) {
        const k = await read(7)
        if (k[0]) keys.push(k.readUInt32BE(3))
      } else if (message === 5) {
        const p = await read(5)
        if (p[0]) pointer.push({ buttons: p[0], x: p.readUInt16BE(1), y: p.readUInt16BE(3) })
      } else if (message === 6) {
        const head = await read(7)
        clipboard.push((await read(head.readUInt32BE(3))).toString('latin1'))
      } else return void sock.destroy()
    }
  }

  const server = net.createServer((sock) => {
    count++
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
    sock.on('error', () => undefined)
    void serve(sock)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    port: (server.address() as net.AddressInfo).port,
    failedLogins: () => failed,
    connections: () => count,
    keys,
    pointer,
    clipboard,
    sendClipboard: (s) => {
      for (const sock of sockets) sock.write(Buffer.concat([Buffer.from([3, 0, 0, 0]), text(s)]))
    },
    dropConnections: () => sockets.forEach((s) => s.destroy()),
    close: () =>
      new Promise((r) => {
        sockets.forEach((s) => s.destroy())
        server.close(() => r())
      })
  }
}
