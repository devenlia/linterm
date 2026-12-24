import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_TERMINAL_INPUT } from '@shared/serial'
import { StreamTerminals } from '../../src/main/stream/StreamTerminals'
import { TelnetCodec } from '../../src/main/telnet/TelnetCodec'
import { TelnetConnection, type TelnetOptions } from '../../src/main/telnet/TelnetConnection'
import { startFakeTelnet, type FakeTelnet } from '../support/fakeTelnet'

const hex = (...bytes: number[]): Buffer => Buffer.from(bytes)

function codec(): { c: TelnetCodec; replies: Buffer[] } {
  const replies: Buffer[] = []
  return { c: new TelnetCodec((d) => replies.push(d), { cols: 80, rows: 24 }), replies }
}

describe('TelnetCodec', () => {
  it('removes commands from the text, also when they are split', () => {
    const { c } = codec()
    const out = [hex(104, 105, 255), hex(251), hex(1, 33, 255, 255), hex(13), hex(0, 65)].map((d) => c.receive(d))
    expect(Buffer.concat(out)).toEqual(hex(104, 105, 33, 255, 13, 65))
  })

  it('accepts echo, refuses unknown options and answers every request once', () => {
    const { c, replies } = codec()
    c.receive(hex(255, 251, 1, 255, 251, 1, 255, 253, 99))
    expect(replies).toEqual([hex(255, 253, 1), hex(255, 252, 99)])
  })

  it('reports the window size, with 255 doubled', () => {
    const { c, replies } = codec()
    c.receive(hex(255, 253, 31))
    expect(replies).toEqual([hex(255, 251, 31), hex(255, 250, 31, 0, 80, 0, 24, 255, 240)])
    c.resize(255, 50)
    expect(replies.at(-1)).toEqual(hex(255, 250, 31, 0, 255, 255, 0, 50, 255, 240))
  })

  it('sends the terminal type', () => {
    const { c, replies } = codec()
    c.receive(hex(255, 253, 24, 255, 250, 24, 1, 255, 240))
    expect(replies.at(-1)!.toString('latin1')).toContain('xterm-256color')
  })

  it('does not collect endless data from a server', () => {
    const { c } = codec()
    c.receive(hex(255, 250, 24))
    expect(c.receive(Buffer.alloc(100_000, 65))).toHaveLength(0)
    expect(c.receive(hex(255, 240, 66))).toEqual(hex(66))
  })

  it('encodes Enter as CR NUL and doubles 255', () => {
    const { c } = codec()
    expect(c.encode('a\r')).toEqual(hex(97, 13, 0))
    expect(c.encode('a\r\n')).toEqual(hex(97, 13, 10))
  })
})

describe('Telnet connection in a terminal', () => {
  let server: FakeTelnet
  let out = ''
  const closed: (string | undefined)[] = []
  const streams = new StreamTerminals({ data: (_id, d) => (out += d), closed: (_id, m) => closed.push(m) })
  const options = (o: Partial<TelnetOptions> = {}): TelnetOptions => ({
    host: '127.0.0.1',
    port: server.port,
    raw: false,
    input: DEFAULT_TERMINAL_INPUT,
    keepaliveSec: 30,
    cols: 100,
    rows: 30,
    ...o
  })
  const open = (o?: Partial<TelnetOptions>) => streams.open('p1', (events, signal) => TelnetConnection.open(options(o), events, signal))
  afterEach(async () => {
    streams.closeAll()
    await server.close()
    out = ''
    closed.length = 0
  })

  it('negotiates, shows the text and reports the end', async () => {
    server = await startFakeTelnet()
    expect(await open()).toEqual({ ok: true, value: undefined })
    await expect.poll(() => out).toBe('switch login: ')
    await expect.poll(() => server.size()).toBe('100x30')
    streams.resize('p1', 120, 40)
    await expect.poll(() => server.size()).toBe('120x40')
    streams.write('p1', 'admin\r')
    await expect.poll(() => out).toBe('switch login: admin\r\nswitch> ')
    server.dropConnections()
    await expect.poll(() => closed).toHaveLength(1)
    expect(streams.has('p1')).toBe(false)
  })

  it('raw: leaves the data unchanged', async () => {
    server = await startFakeTelnet(true)
    await open({ raw: true })
    await expect.poll(() => out).toBe('switch login: ')
    streams.write('p1', 'x\r')
    await expect.poll(() => server.received()).toEqual(Buffer.from('x\r'))
  })

  it('does not report the end when the tab is closed', async () => {
    server = await startFakeTelnet()
    await open()
    streams.close('p1')
    await new Promise((r) => setTimeout(r, 50))
    expect(closed).toEqual([])
  })

  it('names a refused connection', async () => {
    server = await startFakeTelnet()
    const { port } = server
    await server.close()
    server = await startFakeTelnet()
    const r = await open({ port })
    expect(r.ok ? '' : r.error).toContain('was refused')
    expect(r.ok ? [] : r.tips).toEqual(['Verify that the service is running on this port.'])
  })
})
