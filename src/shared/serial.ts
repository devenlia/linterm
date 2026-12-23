import { z } from 'zod'

/** Serial ports: settings of a connection, detected ports and their names */

export const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600] as const
/** Offered first when the speed of an open connection is changed */
export const COMMON_BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const
export const BAUD_RATE_MAX = 12_000_000
export const DATA_BITS = [8, 7, 6, 5] as const
export const PARITIES = ['none', 'even', 'odd', 'mark', 'space'] as const
export type Parity = (typeof PARITIES)[number]
export const STOP_BITS = [1, 1.5, 2] as const
export const FLOW_CONTROLS = ['none', 'rtscts', 'xonxoff'] as const
export type FlowControl = (typeof FLOW_CONTROLS)[number]
export const LINE_DELAY_MAX_MS = 5000

/** How the keys of the terminal are sent; used by serial and Telnet connections */
export const TerminalInputSchema = z.object({
  /** What the backspace key sends: DEL (0x7f) or BS (0x08, ^H) */
  backspace: z.enum(['del', 'bs']).catch('del'),
  /** What the Enter key sends */
  newline: z.enum(['cr', 'lf', 'crlf']).catch('cr'),
  /** Show typed characters, for devices that do not send them back */
  localEcho: z.boolean().catch(false),
  /** Pause after each line of pasted text, for devices that lose characters otherwise */
  lineDelayMs: z.number().int().min(0).max(LINE_DELAY_MAX_MS).catch(0)
})
export type TerminalInput = z.infer<typeof TerminalInputSchema>
export const DEFAULT_TERMINAL_INPUT: TerminalInput = TerminalInputSchema.parse({})

export const SerialOptionsSchema = TerminalInputSchema.extend({
  baudRate: z.number().int().min(50).max(BAUD_RATE_MAX).catch(9600),
  dataBits: z.union([z.literal(5), z.literal(6), z.literal(7), z.literal(8)]).catch(8),
  parity: z.enum(PARITIES).catch('none'),
  stopBits: z.union([z.literal(1), z.literal(1.5), z.literal(2)]).catch(1),
  flowControl: z.enum(FLOW_CONTROLS).catch('none')
})
export type SerialOptions = z.infer<typeof SerialOptionsSchema>
export const DEFAULT_SERIAL_OPTIONS: SerialOptions = SerialOptionsSchema.parse({})

export const SERIAL_PATH_MAX = 255
/**
 * Name of a serial port as the operating system uses it. Sessions can come from shared or imported files,
 * so only names of devices are accepted, never other files or paths on other computers.
 */
export function isSerialPath(path: string): boolean {
  if (path.length > SERIAL_PATH_MAX) return false
  return /^COM[1-9]\d{0,2}$/i.test(path) || (/^\/dev\/[\w.+:@-]+(\/[\w.+:@-]+)*$/.test(path) && !path.split('/').includes('..'))
}

/** Remembers a device even when it gets another port name */
export const DEVICE_KEY_MAX = 300

/** A serial port of this computer */
export interface SerialPort {
  /** e.g. COM4, /dev/ttyUSB0 or /dev/cu.usbserial-1410 */
  path: string
  /** Name of the device; empty if the system does not know it */
  name: string
  /** Plugged in over USB: shown in the sidebar without being asked for */
  usb: boolean
  deviceKey: string
}

/** What the serial port library reports about a port */
export interface RawPort {
  path: string
  manufacturer?: string
  serialNumber?: string
  pnpId?: string
  vendorId?: string
  productId?: string
  /** Windows only */
  friendlyName?: string
}

/** Ports that macOS always offers and that belong to no device */
const MAC_BUILT_IN = /^\/dev\/(tty|cu)\.(Bluetooth-Incoming-Port|debug-console|wlan-debug)$/

export function describePort(raw: RawPort, platform: string): SerialPort | null {
  if (!raw.path || !isSerialPath(raw.path) || MAC_BUILT_IN.test(raw.path)) return null
  // On macOS, /dev/tty.* waits for a carrier signal when it is opened; /dev/cu.* is the same port without that
  const path = platform === 'darwin' ? raw.path.replace(/^\/dev\/tty\./, '/dev/cu.') : raw.path
  const usb = !!raw.vendorId && !!raw.productId
  const deviceKey = usb ? ['usb', raw.vendorId, raw.productId, raw.serialNumber ?? ''].join(':').toLowerCase().slice(0, DEVICE_KEY_MAX) : `port:${path}`
  return { path, name: portName(raw), usb, deviceKey }
}

function portName(raw: RawPort): string {
  // Windows: "USB-SERIAL CH340 (COM7)"
  const friendly = raw.friendlyName?.replace(/\s*\(COM\d+\)\s*$/i, '').trim()
  if (friendly) return clean(friendly)
  // Linux: "usb-FTDI_FT232R_USB_UART_A5069RR4-if00-port0" ends with the serial number
  const id = /^usb-(.+?)(?:-if\d+)?(?:-port\d+)?$/.exec(raw.pnpId ?? '')?.[1]
  if (id) {
    const serial = raw.serialNumber
    const product = serial && id.endsWith(`_${serial}`) ? id.slice(0, -serial.length - 1) : id
    return clean(product.replace(/_+/g, ' '))
  }
  return clean(raw.manufacturer ?? '')
}

/** Names come from the device: no control characters and no endless texts in the UI */
function clean(name: string): string {
  return name.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
}

/** Short port name for the UI: "COM4", "ttyUSB0" */
export function portLabel(path: string): string {
  return path.replace(/^\/dev\/(cu\.)?/, '')
}

/** COM2 before COM10, devices in USB ports first */
export function sortPorts(ports: readonly SerialPort[]): SerialPort[] {
  return [...ports].sort((a, b) => Number(b.usb) - Number(a.usb) || a.path.localeCompare(b.path, 'en', { numeric: true }))
}

/**
 * Port of a saved device. The operating system may give it another port name later. Devices without a serial number
 * cannot be told apart, so the saved port wins if such a device is plugged in there.
 */
export function resolvePort(ports: readonly SerialPort[], path: string, deviceKey: string | undefined): string {
  if (!deviceKey?.startsWith('usb:')) return path
  const same = ports.filter((p) => p.deviceKey === deviceKey)
  return same.some((p) => p.path === path) ? path : (same[0]?.path ?? path)
}

/** Data bits, parity and stop bits in the usual short form, e.g. "8N1" */
export function framing(o: Pick<SerialOptions, 'dataBits' | 'parity' | 'stopBits'>): string {
  return `${o.dataBits}${o.parity[0]!.toUpperCase()}${o.stopBits}`
}

export const SERIAL_DEVICES_MAX = 100

/** Adds the settings of a device; the devices used longest ago are dropped when there are too many */
export function addSerialDevice(devices: Readonly<Record<string, SerialOptions>>, deviceKey: string, options: SerialOptions): Record<string, SerialOptions> {
  const others = Object.entries(devices).filter(([key]) => key !== deviceKey)
  return Object.fromEntries([...others, [deviceKey, options] as const].slice(-SERIAL_DEVICES_MAX))
}

const NEWLINES = { cr: '\r', lf: '\n', crlf: '\r\n' } as const

/** Converts input of the terminal (Enter is CR, backspace is DEL) to what the device expects */
export function convertInput(data: string, o: Pick<TerminalInput, 'backspace' | 'newline'>): string {
  let out = data
  if (o.backspace === 'bs') out = out.replaceAll('\x7f', '\b')
  if (o.newline !== 'cr') out = out.replace(/\r\n?/g, NEWLINES[o.newline])
  return out
}

/** What local echo shows for input: only text, line ends and backspace, no escape sequences of special keys */
export function echoOf(data: string): string {
  if (data.startsWith('\x1b')) return ''
  return data
    .replace(/\r\n?/g, '\n')
    .replace(/[\x7f\b]/g, '\b \b')
    .replace(/(?![\b\n\t])\p{Cc}/gu, '')
    .replaceAll('\n', '\r\n')
}
