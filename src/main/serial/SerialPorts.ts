import { readdir, readFile, stat } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { t } from '@shared/i18n'
import { describePort, portLabel, sortPorts, type RawPort, type SerialPort } from '@shared/serial'
import { logger } from '../log/AppLog'

const log = logger('serial')

/** Device files that can be serial ports; the details are only read again when this list changes */
const DEVICE_FILE = /^(tty(S|WCH|ACM|USB|AMA|MFD|O|XRUSB)\d|rfcomm\d|(tty|cu)\.)/

/** Detects the serial ports of this computer. The renderer asks every few seconds, so an unchanged list costs little. */
export class SerialPorts {
  private cache: { signature: string; ports: SerialPort[]; settled: boolean } | null = null
  private running: Promise<SerialPort[]> | null = null
  private failed = false

  list(): Promise<SerialPort[]> {
    this.running ??= this.detect().finally(() => (this.running = null))
    return this.running
  }

  private async detect(): Promise<SerialPort[]> {
    try {
      const signature = await deviceFiles()
      if (signature !== null && this.cache?.settled && this.cache.signature === signature) return this.cache.ports
      const raw = await readPorts()
      const ports = sortPorts(raw.flatMap((r) => describePort(r, process.platform) ?? []))
      // Right after a device was plugged in, the system may not know its name yet: read the details once more
      const settled = this.cache?.signature === signature
      this.cache = { signature: signature ?? '', ports, settled }
      this.failed = false
      return ports
    } catch (err) {
      // Without the list, ports can still be used by entering their name. Logged once, not every few seconds.
      if (!this.failed) log.warn('The serial ports could not be listed', { error: err instanceof Error ? err.message : String(err) })
      this.failed = true
      return []
    }
  }
}

/** Names of the device files; null on Windows, which has none */
async function deviceFiles(): Promise<string | null> {
  if (process.platform === 'win32' || testFile()) return null
  return (await readdir('/dev')).filter((name) => DEVICE_FILE.test(name)).sort().join('\n')
}

/** The end-to-end tests provide their own list */
function testFile(): string | undefined {
  return process.env.LINTERM_E2E ? process.env.LINTERM_SERIAL_PORTS_FILE : undefined
}

async function readPorts(): Promise<RawPort[]> {
  const file = testFile()
  if (file) return JSON.parse(await readFile(file, 'utf8')) as RawPort[]
  // Loaded when needed: an error in the native module must not affect the rest of the app
  const { SerialPort: Port } = await import('serialport')
  const ports = (await Port.list()) as RawPort[]
  if (process.platform !== 'linux') return ports
  const real = await Promise.all(ports.map((p) => hasHardware(p.path)))
  return ports.filter((_, i) => real[i])
}

/** Linux creates /dev/ttyS0 to /dev/ttyS31 even without hardware; the type of those is 0 (unknown) */
async function hasHardware(path: string): Promise<boolean> {
  const name = /^\/dev\/(ttyS\d+)$/.exec(path)?.[1]
  if (!name) return true
  try {
    return (await readFile(`/sys/class/tty/${name}/type`, 'utf8')).trim() !== '0'
  } catch {
    return false // not a real port
  }
}

/** Turns errors of the operating system into messages for the user */
export async function describeSerialError(err: unknown, path: string): Promise<string> {
  const msg = err instanceof Error ? err.message : String(err)
  const port = portLabel(path)
  // Windows reports a port that another program uses as "Access denied"
  if (/cannot lock|resource busy|temporarily unavailable|EBUSY/i.test(msg) || (process.platform === 'win32' && /access (is )?denied/i.test(msg))) {
    return t('The serial port {port} is used by another program. Close that program and connect again.', { port })
  }
  if (/permission denied|EACCES/i.test(msg)) {
    const group = process.platform === 'linux' ? await groupOf(path) : null
    const user = userInfo().username
    return group && group !== 'root'
      ? t('Access to the serial port {port} was denied. Add your user to the group “{group}” with “{command}”, then log out and log in again.', {
          port,
          group,
          command: `sudo usermod -aG ${group} ${user}`
        })
      : t('Access to the serial port {port} was denied.', { port })
  }
  if (/no such file|file not found|no such device|ENOENT|ENXIO/i.test(msg)) {
    return t('The serial port {port} was not found. Verify that the device is plugged in and its driver is installed.', { port })
  }
  return t('The serial port {port} could not be opened: {msg}', { port, msg: msg.replace(/^Error:?\s*/i, '') })
}

async function groupOf(path: string): Promise<string | null> {
  try {
    const { gid } = await stat(path)
    const line = (await readFile('/etc/group', 'utf8')).split('\n').find((l) => l.split(':')[2] === String(gid))
    return line?.split(':')[0] || null
  } catch {
    return null // the message is shown without the command
  }
}
