import { convertInput, echoOf, type TerminalInput } from '@shared/serial'

/**
 * Sends the input of a terminal: converts Enter and backspace, shows it if the device does not, and pauses after
 * each line of pasted text if the device needs that.
 */
export class LineSender {
  private queue: string[] = []
  private timer: NodeJS.Timeout | null = null

  constructor(
    private options: TerminalInput,
    private readonly out: { send(data: string): void; echo(data: Buffer): void }
  ) {}

  setOptions(options: TerminalInput): void {
    this.options = options
  }

  write(data: string): void {
    if (this.options.lineDelayMs === 0 && this.queue.length === 0) return this.send(data)
    // Lines keep their end; typed keys have none and wait only while pasted lines are being sent
    this.queue.push(...(data.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []))
    if (!this.timer) this.next()
  }

  private next(): void {
    this.timer = null
    const line = this.queue.shift()
    if (line === undefined) return
    this.send(line)
    if (this.queue.length === 0 && !/[\r\n]$/.test(line)) return
    this.timer = setTimeout(() => this.next(), /[\r\n]$/.test(line) ? this.options.lineDelayMs : 0)
  }

  private send(data: string): void {
    this.out.send(convertInput(data, this.options))
    const echo = this.options.localEcho ? echoOf(data) : ''
    if (echo) this.out.echo(Buffer.from(echo, 'utf8'))
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.queue = []
  }
}
