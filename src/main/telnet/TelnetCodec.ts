/** Telnet protocol (RFC 854/855) as far as a terminal needs it: echo, terminal type and window size */

const IAC = 255
const DONT = 254
const DO = 253
const WONT = 252
const WILL = 251
const SB = 250
const SE = 240

const BINARY = 0
const ECHO = 1
const SGA = 3
const TTYPE = 24
const NAWS = 31

/** Options the server may use, and options offered by this side */
const ACCEPT_WILL = new Set([BINARY, ECHO, SGA])
const ACCEPT_DO = new Set([BINARY, SGA, TTYPE, NAWS])
/** Longest subnegotiation that is kept; the rest is dropped */
const SB_MAX = 1024

export class TelnetCodec {
  private state: 'data' | 'cr' | 'iac' | 'option' | 'sb' | 'sbIac' = 'data'
  private command = 0
  private sb: number[] = []
  /** Options in use, so that a request is answered only when it changes something (prevents endless loops) */
  private readonly remote = new Set<number>()
  private readonly local = new Set<number>()

  constructor(
    private readonly reply: (data: Buffer) => void,
    private size: { cols: number; rows: number },
    private readonly terminal = 'xterm-256color'
  ) {}

  private data(b: number, out: number[]): void {
    if (b === IAC) {
      this.state = 'iac'
      return
    }
    out.push(b)
    if (b === 13 && !this.remote.has(BINARY)) this.state = 'cr'
  }

  /** Removes the protocol from received data and answers requests of the server */
  receive(chunk: Buffer): Buffer {
    const out: number[] = []
    for (const b of chunk) {
      switch (this.state) {
        case 'cr':
          this.state = 'data'
          // CR NUL is a plain CR
          if (b !== 0) this.data(b, out)
          break
        case 'data':
          this.data(b, out)
          break
        case 'iac':
          if (b === IAC) {
            out.push(IAC)
            this.state = 'data'
          } else if (b >= WILL && b <= DONT) {
            this.command = b
            this.state = 'option'
          } else if (b === SB) {
            this.sb = []
            this.state = 'sb'
          } else this.state = 'data' // other commands need no answer
          break
        case 'option':
          this.state = 'data'
          this.negotiate(this.command, b)
          break
        case 'sb':
          if (b === IAC) this.state = 'sbIac'
          else if (this.sb.length < SB_MAX) this.sb.push(b)
          break
        case 'sbIac':
          if (b === SE) {
            this.state = 'data'
            this.subnegotiate()
          } else {
            if (b === IAC && this.sb.length < SB_MAX) this.sb.push(IAC)
            this.state = 'sb'
          }
          break
      }
    }
    return Buffer.from(out)
  }

  private negotiate(command: number, option: number): void {
    if (command === WILL) {
      if (this.remote.has(option)) return
      if (ACCEPT_WILL.has(option)) this.remote.add(option)
      this.reply(Buffer.from([IAC, ACCEPT_WILL.has(option) ? DO : DONT, option]))
    } else if (command === WONT) {
      if (this.remote.delete(option)) this.reply(Buffer.from([IAC, DONT, option]))
    } else if (command === DO) {
      if (this.local.has(option)) return
      if (ACCEPT_DO.has(option)) this.local.add(option)
      this.reply(Buffer.from([IAC, ACCEPT_DO.has(option) ? WILL : WONT, option]))
      if (option === NAWS) this.sendSize()
    } else if (this.local.delete(option)) this.reply(Buffer.from([IAC, WONT, option]))
  }

  private subnegotiate(): void {
    // TERMINAL-TYPE SEND → TERMINAL-TYPE IS <name>
    if (this.sb[0] === TTYPE && this.sb[1] === 1 && this.local.has(TTYPE)) {
      this.reply(Buffer.concat([Buffer.from([IAC, SB, TTYPE, 0]), Buffer.from(this.terminal, 'ascii'), Buffer.from([IAC, SE])]))
    }
  }

  resize(cols: number, rows: number): void {
    this.size = { cols, rows }
    if (this.local.has(NAWS)) this.sendSize()
  }

  private sendSize(): void {
    const { cols, rows } = this.size
    const value = [cols >> 8, cols & 255, rows >> 8, rows & 255].flatMap((b) => (b === IAC ? [IAC, IAC] : [b]))
    this.reply(Buffer.from([IAC, SB, NAWS, ...value, IAC, SE]))
  }

  /** Prepares input for sending */
  encode(text: string): Buffer {
    const out: number[] = []
    const bytes = Buffer.from(text, 'utf8')
    bytes.forEach((b, i) => {
      out.push(b)
      if (b === IAC) out.push(IAC)
      // A CR on its own is sent as CR NUL
      if (b === 13 && bytes[i + 1] !== 10 && !this.local.has(BINARY)) out.push(0)
    })
    return Buffer.from(out)
  }
}
