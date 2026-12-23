import * as pty from 'node-pty'

export interface SerialDevice {
  /** Path of the virtual serial port, e.g. /dev/pts/3 */
  path: string
  received: () => string
  send(data: string): void
  unplug(): void
}

/**
 * Virtual serial port for Linux: a pseudo terminal, which behaves like a port without hardware.
 * Other systems cannot open one through the serial port library.
 */
export async function startSerialDevice(): Promise<SerialDevice> {
  const proc = pty.spawn('/bin/sh', ['-c', 'stty raw -echo; tty; exec sleep 600'], { cols: 80, rows: 24 })
  let received = ''
  const path = await new Promise<string>((resolve) => {
    const first = proc.onData((d) => {
      received += d
      const m = /(\/dev\/\S+)\r?\n/.exec(received)
      if (!m) return
      first.dispose()
      received = ''
      proc.onData((x) => (received += x))
      resolve(m[1]!)
    })
  })
  return { path, received: () => received, send: (data) => proc.write(data), unplug: () => proc.kill('SIGKILL') }
}
