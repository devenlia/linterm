import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startSerialDevice } from '../support/serialDevice'
import { expect, expectTerminalFocus, launch, quitApp, readJsonFile, SHOTS, tempUserData, terminalText, test } from './helpers'

// A pseudo terminal stands in for the port, which works on Linux only
test.skip(process.platform !== 'linux')

const usb = (path: string) => ({ path, pnpId: 'usb-Example_USB_Serial_X1-if00-port0', serialNumber: 'X1', vendorId: '0403', productId: '6001' })

test('serial port: appears when plugged in, opens with one click and keeps its settings', async () => {
  const ud = tempUserData()
  const list = join(ud, 'ports.json')
  writeFileSync(list, '[]')
  const { app, page, errors } = await launch(ud, { LINTERM_SERIAL_PORTS_FILE: list })
  // Started after the app: a child process inherits the pseudo terminal and would keep it open
  const device = await startSerialDevice()
  const name = device.path.replace('/dev/', '')
  const entry = page.getByTestId(`sidebar-serial-${name}`)
  try {
    await expect(page.getByTestId('sidebar-local')).toBeVisible()
    await expect(entry).toHaveCount(0)
    // Ports without a USB device are offered in the menu only
    writeFileSync(list, JSON.stringify([usb(device.path), { path: '/dev/ttyS0' }]))
    await expect(entry).toContainText('Example USB Serial')
    await expect(page.getByTestId('sidebar-serial-ttyS0')).toHaveCount(0)

    // The first time, the settings are asked for
    await entry.click()
    await expect(page.getByTestId('serial-baud')).toHaveValue('9600')
    await page.getByTestId('serial-baud').selectOption('115200')
    await page.getByTestId('serial-dialog-submit').click()
    await expect(page.getByTestId('tab-type-serial')).toBeVisible()
    await expect(page.getByTestId('serial-speed')).toHaveText('115200 baud')
    await expect(page.getByTestId('serial-framing')).toHaveText('8N1')
    await expect(entry.getByTestId('serial-open')).toBeVisible()
    device.send('Press RETURN to get started.\r\nRouter>')
    await expect.poll(() => terminalText(page)).toContain('Router>')
    await expect(page.getByTestId('tab-header')).toContainText('115200 baud · 8N1')
    await expectTerminalFocus(page)
    await page.keyboard.type('enable')
    await page.keyboard.press('Enter')
    await expect.poll(() => device.received()).toBe('enable\r')

    // Another click shows the tab that is open, a split cannot open the port twice
    await page.getByTestId('sidebar-local').click()
    await entry.click()
    await expect(page.getByTestId('tab-type-serial')).toHaveCount(1)
    await page.screenshot({ path: join(SHOTS, 'serial.png') })
    await page.getByTestId('split-right').click()
    await expect(page.getByTestId('split-local')).toBeVisible()
    await expect(page.getByTestId('split-same')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Change the speed while connected
    await page.getByTestId('serial-speed').click()
    await page.getByTestId('serial-speed-19200').click()
    await expect(page.getByTestId('serial-speed')).toHaveText('19200 baud')
    await expect.poll(async () => Object.values((await readJsonFile<{ serialDevices?: Record<string, { baudRate: number }> }>(join(ud, 'settings.json')))?.serialDevices ?? {})[0]?.baudRate).toBe(19200)

    // Unplugged: the output stays
    device.unplug()
    writeFileSync(list, '[]')
    await expect(page.getByTestId('tab-notice')).toContainText('The serial port was disconnected.')
    expect(await terminalText(page)).toContain('Router>')
    await expect(entry).toHaveCount(0)

    // Plugged in again as another port: known device, no dialog
    const again = await startSerialDevice()
    writeFileSync(list, JSON.stringify([usb(again.path)]))
    await page.getByTestId(`sidebar-serial-${again.path.replace('/dev/', '')}`).click()
    await expect(page.getByTestId('serial-speed')).toHaveText('19200 baud')
    again.unplug()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('serial port saved as a session, and hidden in the sidebar', async () => {
  const ud = tempUserData()
  const list = join(ud, 'ports.json')
  const device = await startSerialDevice()
  writeFileSync(list, JSON.stringify([usb(device.path)]))
  const { app, page, errors } = await launch(ud, { LINTERM_SERIAL_PORTS_FILE: list })
  const entry = page.getByTestId(`sidebar-serial-${device.path.replace('/dev/', '')}`)
  try {
    await entry.click({ button: 'right' })
    await page.getByTestId('serial-save-session').click()
    await expect(page.getByTestId('session-protocol')).toHaveValue('serial')
    await expect(page.getByTestId('session-serial-port')).toHaveValue(device.path)
    await expect(page.getByTestId('session-host')).toHaveCount(0)
    await page.getByTestId('session-name').fill('Core switch')
    await page.getByTestId('serial-baud').selectOption('custom')
    await page.getByTestId('serial-baud-custom').fill('74880')
    await page.getByTestId('session-options-input-toggle').click()
    await page.getByTestId('input-newline').selectOption('crlf')
    await page.screenshot({ path: join(SHOTS, 'serial-editor.png') })
    await page.getByTestId('session-save-connect').click()
    await expect(page.getByTestId('serial-speed')).toHaveText('74880 baud')
    await expectTerminalFocus(page)
    await page.keyboard.type('x')
    await page.keyboard.press('Enter')
    await expect.poll(() => device.received()).toBe('x\r\n')
    await expect(page.getByTestId('tree-item-Core switch').getByTestId('session-type-serial')).toBeVisible()

    await entry.click({ button: 'right' })
    await page.getByTestId('serial-hide').click()
    await expect(entry).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    device.unplug()
  }
})
