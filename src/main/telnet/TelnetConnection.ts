import net from 'node:net'
import { t } from '@shared/i18n'
import type { TerminalInput } from '@shared/serial'
import type { Stream, StreamEvents } from '../stream/StreamTerminals'
import { LineSender } from '../stream/LineSender'
import { connectTcp, describeTcpError, type OpenSocket } from '../net/connectTcp'
import { TelnetCodec } from './TelnetCodec'

export interface TelnetOptions {
  host: string
  port: number
  /** Without the Telnet protocol: all bytes are passed on unchanged */
  raw: boolean
  input: TerminalInput
  keepaliveSec: number
  cols: number
  rows: number
}

/** Terminal on a Telnet or raw TCP connection */
export class TelnetConnection implements Stream {
  private readonly codec: TelnetCodec | null
  private readonly sender: LineSender
  private closing = false

  private constructor(
    private readonly socket: net.Socket,
    o: TelnetOptions,
    events: StreamEvents
  ) {
    this.codec = o.raw ? null : new TelnetCodec((data) => socket.write(data), { cols: o.cols, rows: o.rows })
    this.sender = new LineSender(o.input, {
      send: (data) => {
        if (socket.writable) socket.write(this.codec ? this.codec.encode(data) : Buffer.from(data, 'utf8'))
      },
      echo: (data) => events.data(data)
    })
    let error: Error | null = null
    socket.setNoDelay(true)
    socket.setKeepAlive(o.keepaliveSec > 0, o.keepaliveSec * 1000)
    socket.on('data', (chunk: Buffer) => events.data(this.codec ? this.codec.receive(chunk) : chunk))
    socket.on('error', (err) => (error = err))
    socket.on('close', () => {
      this.sender.stop()
      if (!this.closing) events.closed(error ? describeTcpError(error, o.host, o.port).message : t('The connection was closed by the server.'))
    })
  }

  static async open(o: TelnetOptions, events: StreamEvents, signal: AbortSignal, openSocket?: OpenSocket): Promise<TelnetConnection> {
    return new TelnetConnection(await connectTcp({ protocol: 'telnet', host: o.host, port: o.port }, signal, openSocket), o, events)
  }

  write(data: string): void {
    this.sender.write(data)
  }

  resize(cols: number, rows: number): void {
    this.codec?.resize(cols, rows)
  }

  close(): void {
    this.closing = true
    this.socket.destroy()
  }
}
