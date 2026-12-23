import type { SerialPort as Port } from 'serialport'
import { t } from '@shared/i18n'
import { isSerialPath, type SerialOptions } from '@shared/serial'
import type { Stream, StreamEvents } from '../stream/StreamTerminals'
import { LineSender } from '../stream/LineSender'
import { describeSerialError } from './SerialPorts'

const BREAK_MS = 300

/** Ports that are being closed: opening one again before that is done would fail as "in use" */
const closing = new Map<string, Promise<void>>()

function closePort(path: string, port: Port): void {
  if (!port.isOpen) return
  const done = call((cb) => port.close(cb))
    // The device is gone, so there is nothing left to close
    .catch(() => undefined)
    .finally(() => {
      if (closing.get(path) === done) closing.delete(path)
    })
  closing.set(path, done)
}

/** Terminal on a serial port */
export class SerialConnection implements Stream {
  private closing = false
  /** The tab was closed */
  private disposed = false
  /** Control lines as set by the user; both are on when a port is opened */
  private lines = { dtr: true, rts: true }
  private readonly sender: LineSender

  private constructor(
    readonly path: string,
    private port: Port,
    private options: SerialOptions,
    private readonly events: StreamEvents
  ) {
    this.sender = new LineSender(options, {
      send: (data) => {
        // Errors while writing also close the port, which is reported there
        if (this.port.isOpen) this.port.write(data, 'utf8')
      },
      echo: (data) => events.data(data)
    })
    this.watch(port)
  }

  static async open(path: string, options: SerialOptions, events: StreamEvents): Promise<SerialConnection> {
    return new SerialConnection(path, await openPort(path, options), options, events)
  }

  private watch(port: Port): void {
    port.on('data', (chunk: Buffer) => this.events.data(chunk))
    port.on('error', () => undefined) // followed by 'close' if the port cannot be used anymore
    port.on('close', () => {
      if (this.closing || port !== this.port) return
      this.sender.stop()
      this.events.closed(t('The serial port was disconnected.'))
    })
  }

  write(data: string): void {
    this.sender.write(data)
  }

  /** Changes the settings while connected. Only the speed can be changed on an open port, the rest needs to open it again. */
  async update(options: SerialOptions): Promise<void> {
    const old = this.options
    this.sender.setOptions(options)
    this.options = options
    const sameFrame =
      old.dataBits === options.dataBits && old.parity === options.parity && old.stopBits === options.stopBits && old.flowControl === options.flowControl
    if (sameFrame && old.baudRate === options.baudRate) return
    try {
      if (sameFrame) return await call((done) => this.port.update({ baudRate: options.baudRate }, done))
      const previous = this.port
      this.closing = true
      await call((done) => previous.close(done))
      this.port = await openPort(this.path, options)
      // The tab was closed while the port was opened again
      if (this.disposed) return closePort(this.path, this.port)
      this.closing = false
      this.watch(this.port)
      if (!this.lines.dtr || !this.lines.rts) await this.setLines(this.lines)
    } catch (err) {
      const message = await describeSerialError(err, this.path)
      this.options = old
      this.sender.setOptions(old)
      if (this.closing && !this.disposed) this.events.closed(message)
      throw new Error(message, { cause: err })
    }
  }

  async setLines(lines: { dtr: boolean; rts: boolean }): Promise<void> {
    await call((done) => this.port.set({ ...lines, brk: false }, done))
    this.lines = lines
  }

  /** Holds the line in the break state, e.g. to interrupt the boot loader of a switch */
  async sendBreak(): Promise<void> {
    await call((done) => this.port.set({ ...this.lines, brk: true }, done))
    await new Promise((r) => setTimeout(r, BREAK_MS))
    if (this.port.isOpen) await call((done) => this.port.set({ ...this.lines, brk: false }, done))
  }

  close(): void {
    this.disposed = true
    this.closing = true
    this.sender.stop()
    closePort(this.path, this.port)
  }
}

function call(fn: (done: (err?: Error | null) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())))
}

async function openPort(path: string, o: SerialOptions): Promise<Port> {
  if (!isSerialPath(path)) throw new Error(t('“{path}” is not a serial port.', { path }))
  await closing.get(path)
  const { SerialPort } = await import('serialport')
  const port = new SerialPort({
    path,
    baudRate: o.baudRate,
    dataBits: o.dataBits,
    parity: o.parity,
    stopBits: o.stopBits,
    rtscts: o.flowControl === 'rtscts',
    xon: o.flowControl === 'xonxoff',
    xoff: o.flowControl === 'xonxoff',
    autoOpen: false
  })
  try {
    await call((done) => port.open(done))
  } catch (err) {
    throw new Error(await describeSerialError(err, path), { cause: err })
  }
  return port
}
