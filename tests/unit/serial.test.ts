import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SessionConfigSchema, SettingsObjectSchema } from '@shared/types'
import {
  addSerialDevice,
  convertInput,
  DEFAULT_SERIAL_OPTIONS,
  describePort,
  echoOf,
  framing,
  isSerialPath,
  portLabel,
  resolvePort,
  SERIAL_DEVICES_MAX,
  SerialOptionsSchema,
  sortPorts,
  type SerialPort
} from '@shared/serial'
import { LineSender } from '../../src/main/stream/LineSender'
import { SerialConnection } from '../../src/main/serial/SerialConnection'
import { describeSerialError } from '../../src/main/serial/SerialPorts'
import { startSerialDevice, type SerialDevice } from '../support/serialDevice'

describe('serial port names', () => {
  it('accepts device names only', () => {
    for (const ok of ['COM3', 'com12', '/dev/ttyUSB0', '/dev/cu.usbserial-1410', '/dev/serial/by-id/usb-FTDI_A5-if00-port0']) expect(isSerialPath(ok), ok).toBe(true)
    for (const bad of ['', 'COM0', 'COM3.txt', '/etc/passwd', '/dev/../etc/passwd', '\\\\server\\pipe\\x', '/dev/', 'C:\\x', '/dev/tty USB0']) expect(isSerialPath(bad), bad).toBe(false)
  })

  it('describes ports of every system', () => {
    expect(describePort({ path: 'COM7', friendlyName: 'USB-SERIAL CH340 (COM7)', vendorId: '1A86', productId: '7523' }, 'win32')).toEqual({
      path: 'COM7',
      name: 'USB-SERIAL CH340',
      usb: true,
      deviceKey: 'usb:1a86:7523:'
    })
    expect(
      describePort({ path: '/dev/ttyUSB0', pnpId: 'usb-FTDI_FT232R_USB_UART_A5069RR4-if00-port0', serialNumber: 'A5069RR4', vendorId: '0403', productId: '6001' }, 'linux')
    ).toMatchObject({ name: 'FTDI FT232R USB UART', deviceKey: 'usb:0403:6001:a5069rr4' })
    expect(describePort({ path: '/dev/tty.usbserial-1410', manufacturer: 'FTDI', vendorId: '0403', productId: '6001' }, 'darwin')).toMatchObject({ path: '/dev/cu.usbserial-1410', name: 'FTDI' })
    expect(describePort({ path: 'COM1', friendlyName: 'Communications Port (COM1)' }, 'win32')).toMatchObject({ usb: false, deviceKey: 'port:COM1' })
    expect(describePort({ path: '/dev/tty.Bluetooth-Incoming-Port' }, 'darwin')).toBeNull()
  })

  it('removes control characters from the name of a device', () => {
    expect(describePort({ path: 'COM3', manufacturer: 'Evil\u001b[2J\nname', vendorId: '1', productId: '2' }, 'win32')?.name).toBe('Evil [2J name')
  })

  it('shortens names and sorts by number, USB first', () => {
    expect(['COM4', '/dev/ttyUSB0', '/dev/cu.usbmodem1'].map(portLabel)).toEqual(['COM4', 'ttyUSB0', 'usbmodem1'])
    const p = (path: string, usb: boolean): SerialPort => ({ path, usb, name: '', deviceKey: path })
    expect(sortPorts([p('COM1', false), p('COM10', true), p('COM2', true)]).map((x) => x.path)).toEqual(['COM2', 'COM10', 'COM1'])
  })

  it('finds a device again that got another port name', () => {
    const at = (path: string, deviceKey: string): SerialPort => ({ path, deviceKey, name: '', usb: true })
    expect(resolvePort([at('COM9', 'usb:1:2:x')], 'COM4', 'usb:1:2:x')).toBe('COM9')
    expect(resolvePort([at('COM4', 'usb:1:2:'), at('COM9', 'usb:1:2:')], 'COM9', 'usb:1:2:')).toBe('COM9')
    expect(resolvePort([at('COM9', 'usb:7:7:')], 'COM4', 'usb:1:2:')).toBe('COM4')
    expect(resolvePort([], 'COM4', undefined)).toBe('COM4')
  })
})

describe('serial settings', () => {
  it('uses 9600 8N1 by default and repairs invalid values', () => {
    expect(DEFAULT_SERIAL_OPTIONS).toMatchObject({ baudRate: 9600, flowControl: 'none', newline: 'cr', backspace: 'del' })
    expect(framing(DEFAULT_SERIAL_OPTIONS)).toBe('8N1')
    expect(framing({ dataBits: 7, parity: 'even', stopBits: 2 })).toBe('7E2')
    expect(SerialOptionsSchema.parse({ baudRate: -1, parity: 'x', dataBits: 7 })).toMatchObject({ baudRate: 9600, parity: 'none', dataBits: 7 })
  })

  it('keeps the devices used last', () => {
    let devices = {}
    for (let i = 0; i <= SERIAL_DEVICES_MAX; i++) devices = addSerialDevice(devices, `usb:${i}`, DEFAULT_SERIAL_OPTIONS)
    expect(Object.keys(devices)).toHaveLength(SERIAL_DEVICES_MAX)
    expect(devices).not.toHaveProperty('usb:0')
    devices = addSerialDevice(devices, 'usb:1', { ...DEFAULT_SERIAL_OPTIONS, baudRate: 115200 })
    expect(Object.keys(devices).at(-1)).toBe('usb:1')
  })

  it('loads settings files of earlier versions and drops broken entries only', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ showSerialPorts: true, serialDevices: {} })
    const s = SettingsObjectSchema.parse({ serialDevices: { 'usb:1': { baudRate: 115200 }, bad: 5 } })
    expect(s.serialDevices).toEqual({ 'usb:1': { ...DEFAULT_SERIAL_OPTIONS, baudRate: 115200 } })
  })

  it('loads sessions of earlier versions without the new fields', () => {
    const c = SessionConfigSchema.parse({ protocol: 'ssh', host: 'a.example.com', port: 22, username: 'alice', auth: 'password' })
    for (const key of ['serial', 'telnetRaw', 'vncViewOnly', 'command', 'commandImported']) expect(c[key as keyof typeof c]).toBeUndefined()
  })
})

describe('terminal input', () => {
  it('converts Enter and backspace', () => {
    expect(convertInput('a\r\x7f', { newline: 'cr', backspace: 'del' })).toBe('a\r\x7f')
    expect(convertInput('a\r\x7f', { newline: 'crlf', backspace: 'bs' })).toBe('a\r\n\b')
    expect(convertInput('a\r\nb\r', { newline: 'lf', backspace: 'del' })).toBe('a\nb\n')
  })

  it('shows typed text, but no escape sequences', () => {
    expect(echoOf('ls\r')).toBe('ls\r\n')
    expect(echoOf('\x1b[A')).toBe('')
    expect(echoOf('\x7f')).toBe('\b \b')
    expect(echoOf('a\x03')).toBe('a')
  })

  it('pauses after each pasted line and keeps the order', async () => {
    const sent: { data: string; at: number }[] = []
    const sender = new LineSender({ ...DEFAULT_SERIAL_OPTIONS, lineDelayMs: 40 }, { send: (data) => sent.push({ data, at: Date.now() }), echo: () => undefined })
    sender.write('one\rtwo\rthree')
    sender.write('!')
    await expect.poll(() => sent.map((s) => s.data).join('|')).toBe('one\r|two\r|three|!')
    expect(sent[1]!.at - sent[0]!.at).toBeGreaterThanOrEqual(35)
    expect(sent[2]!.at - sent[1]!.at).toBeGreaterThanOrEqual(35)
  })
})

describe('errors of serial ports', () => {
  it('names the cause and what to do', async () => {
    expect(await describeSerialError(new Error('Error: No such file or directory, cannot open /dev/ttyUSB9'), '/dev/ttyUSB9')).toContain('was not found')
    expect(await describeSerialError(new Error('Error Resource temporarily unavailable Cannot lock port'), '/dev/ttyUSB9')).toContain('used by another program')
    expect(await describeSerialError(new Error('Error: Permission denied, cannot open /dev/ttyUSB9'), '/dev/ttyUSB9')).toContain('was denied')
  })
})

// Pseudo terminals stand in for a serial port on Linux only
describe.runIf(process.platform === 'linux')('SerialConnection', () => {
  let device: SerialDevice | null = null
  let connection: SerialConnection | null = null
  afterEach(() => {
    connection?.close()
    device?.unplug()
    connection = device = null
  })

  it('sends, receives, changes the speed and reports an unplugged device', async () => {
    device = await startSerialDevice()
    let data = ''
    const closed: (string | undefined)[] = []
    connection = await SerialConnection.open(device.path, DEFAULT_SERIAL_OPTIONS, { data: (d) => (data += d.toString()), closed: (m) => closed.push(m) })
    device.send('Router>')
    await expect.poll(() => data).toBe('Router>')
    connection.write('enable\r')
    await expect.poll(() => device!.received()).toBe('enable\r')

    await connection.update({ ...DEFAULT_SERIAL_OPTIONS, baudRate: 115200, newline: 'crlf' })
    connection.write('x\r')
    await expect.poll(() => device!.received()).toBe('enable\rx\r\n')
    // Needs to open the port again
    await connection.update({ ...DEFAULT_SERIAL_OPTIONS, stopBits: 2 })
    device.send('again')
    await expect.poll(() => data).toBe('Router>again')
    expect(closed).toEqual([])

    device.unplug()
    await expect.poll(() => closed).toEqual(['The serial port was disconnected.'])
  })

  it('opens a port again right after it was closed, and only once at a time', async () => {
    device = await startSerialDevice()
    const events = { data: () => undefined, closed: () => undefined }
    connection = await SerialConnection.open(device.path, DEFAULT_SERIAL_OPTIONS, events)
    await expect(SerialConnection.open(device.path, DEFAULT_SERIAL_OPTIONS, events)).rejects.toThrow('used by another program')
    connection.close()
    connection = await SerialConnection.open(device.path, DEFAULT_SERIAL_OPTIONS, events)
  })

  it('refuses paths that are no serial port', async () => {
    await expect(SerialConnection.open('/etc/hostname', DEFAULT_SERIAL_OPTIONS, { data: () => undefined, closed: () => undefined })).rejects.toThrow('is not a serial port')
  })
})
