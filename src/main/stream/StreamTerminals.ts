import { StringDecoder } from 'node:string_decoder'
import { t } from '@shared/i18n'
import type { Result } from '@shared/types'

/** Connection behind a terminal that is neither a shell nor SSH: a serial port or a Telnet connection */
export interface Stream {
  write(data: string): void
  resize?(cols: number, rows: number): void
  /** Ends the connection; `closed` is not reported afterwards */
  close(): void
}

export interface StreamEvents {
  data(chunk: Buffer): void
  /** The connection ended by itself; `message`: why, if it is known */
  closed(message?: string): void
}

/** Opens a connection; fails with a message for the user. `signal` ends the attempt when the tab is closed. */
export type OpenStream = (events: StreamEvents, signal: AbortSignal) => Promise<Stream>

interface Entry {
  stream: Stream | null
  abort: AbortController
  buffer: string
  scheduled: boolean
}

/** Terminals on serial ports and Telnet connections. Every terminal has its own connection. */
export class StreamTerminals {
  private readonly entries = new Map<string, Entry>()

  constructor(
    private readonly events: {
      data(paneId: string, data: string): void
      closed(paneId: string, message?: string): void
    }
  ) {}

  has(paneId: string): boolean {
    return this.entries.has(paneId)
  }

  async open(paneId: string, open: OpenStream): Promise<Result> {
    this.close(paneId)
    const entry: Entry = { stream: null, abort: new AbortController(), buffer: '', scheduled: false }
    this.entries.set(paneId, entry)
    const decoder = new StringDecoder('utf8')
    let ended: { message?: string } | null = null
    try {
      const stream = await open(
        {
          data: (chunk) => this.push(paneId, entry, decoder.write(chunk)),
          closed: (message) => {
            ended ??= { message }
            // Before `open` returned: reported below, after the renderer knows that the connection was open
            if (entry.stream) this.end(paneId, entry, message)
          }
        },
        entry.abort.signal
      )
      if (this.entries.get(paneId) !== entry) {
        stream.close()
        return { ok: false, error: t('Cancelled') }
      }
      entry.stream = stream
      if (ended) {
        const { message } = ended as { message?: string }
        setImmediate(() => this.end(paneId, entry, message))
      }
      return { ok: true, value: undefined }
    } catch (err) {
      if (this.entries.get(paneId) === entry) this.entries.delete(paneId)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private end(paneId: string, entry: Entry, message?: string): void {
    if (this.entries.get(paneId) !== entry) return
    this.flush(paneId, entry)
    this.entries.delete(paneId)
    this.events.closed(paneId, message)
  }

  private push(paneId: string, entry: Entry, data: string): void {
    if (!data) return
    entry.buffer += data
    if (entry.scheduled) return
    entry.scheduled = true
    setImmediate(() => {
      entry.scheduled = false
      this.flush(paneId, entry)
    })
  }

  private flush(paneId: string, entry: Entry): void {
    const chunk = entry.buffer
    entry.buffer = ''
    if (chunk && this.entries.get(paneId) === entry) this.events.data(paneId, chunk)
  }

  write(paneId: string, data: string): void {
    this.entries.get(paneId)?.stream?.write(data)
  }

  resize(paneId: string, cols: number, rows: number): void {
    this.entries.get(paneId)?.stream?.resize?.(cols, rows)
  }

  close(paneId: string): void {
    const entry = this.entries.get(paneId)
    if (!entry) return
    this.entries.delete(paneId)
    entry.abort.abort()
    entry.stream?.close()
  }

  closeAll(): void {
    for (const id of [...this.entries.keys()]) this.close(id)
  }
}
