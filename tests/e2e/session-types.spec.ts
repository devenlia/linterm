import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startFakeTelnet } from '../support/fakeTelnet'
import { startFakeVnc } from '../support/fakeVnc'
import { expect, expectTerminalFocus, launch, quitApp, readJsonFile, SHOTS, tempUserData, terminalText, test } from './helpers'

async function newSession(page: Page, protocol: string): Promise<void> {
  await page.getByTestId('new-menu').click()
  await page.getByTestId('new-session').click()
  await page.getByTestId(`session-protocol-${protocol}`).click()
}

function withSession(name: string, config: Record<string, unknown>): string {
  const ud = tempUserData()
  const base = { host: '127.0.0.1', port: 1, username: '', auth: 'password', keepaliveSec: 30 }
  writeFileSync(join(ud, 'sessions.json'), JSON.stringify({ version: 1, openFolders: [], tree: [{ id: 's1', kind: 'session', name, config: { ...base, ...config } }] }))
  return ud
}

test('Telnet: created in the editor, marked as unencrypted, connects again', async () => {
  const server = await startFakeTelnet()
  const { app, page, errors } = await launch(tempUserData())
  try {
    await newSession(page, 'telnet')
    await expect(page.getByTestId('session-port')).toHaveValue('23')
    await expect(page.getByTestId('unencrypted-hint')).toBeVisible()
    await expect(page.getByTestId('session-password')).toHaveCount(0)
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-name').fill('Old switch')
    await page.screenshot({ path: join(SHOTS, 'telnet-editor.png') })
    await page.getByTestId('session-save-connect').click()
    await expect.poll(() => terminalText(page)).toContain('switch login:')
    await expect(page.getByTestId('tab-type-telnet')).toBeVisible()
    await expect(page.getByTestId('unencrypted')).toBeVisible()
    // The same header as for SSH, without the shortcut for files
    const header = page.getByTestId('tab-header')
    await expect(header).toHaveAttribute('data-state', 'ready')
    await expect(header).toContainText('Old switch')
    await expect(header).toContainText(`127.0.0.1:${server.port}`)
    await expect(page.getByTestId('tab-header-shortcuts')).not.toContainText('Files')
    expect(await terminalText(page)).toMatch(/^\n{3,}/)
    await expectTerminalFocus(page)
    await page.keyboard.type('admin')
    await page.keyboard.press('Enter')
    await expect.poll(() => terminalText(page)).toContain('switch>')
    await page.screenshot({ path: join(SHOTS, 'telnet.png') })

    server.dropConnections()
    await expect(page.getByTestId('tab-notice')).toContainText('The connection was closed by the server.')
    await expect(page.getByTestId('tab-disconnected')).toBeVisible()
    await expectTerminalFocus(page)
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('tab-type-telnet')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})

test('session editor: tabs for the connection type, with the mouse and the arrow keys', async () => {
  const { app, page, errors } = await launch(tempUserData())
  try {
    await newSession(page, 'rdp')
    const tab = (protocol: string) => page.getByTestId(`session-protocol-${protocol}`)
    await expect(page.getByTestId('session-protocol').getByRole('radio')).toHaveText(['SSH', 'SFTP', 'RDP', 'VNC', 'Telnet', 'Serial', 'Command'])
    await expect(tab('rdp')).toBeChecked()
    await expect(page.getByTestId('session-port')).toHaveValue('3389')

    // The host is kept between types that have one, a changed port as well
    await page.getByTestId('session-host').fill('192.0.2.10')
    await tab('ssh').click()
    await expect(page.getByTestId('session-host')).toHaveValue('192.0.2.10')
    await expect(page.getByTestId('session-port')).toHaveValue('22')
    await page.getByTestId('session-port').fill('2222')
    await tab('sftp').click()
    await expect(page.getByTestId('session-port')).toHaveValue('2222')

    // Arrow keys select the next type; the focus stays on the tabs although the fields change
    await tab('serial').click()
    await tab('serial').focus()
    await page.keyboard.press('ArrowRight')
    await expect(tab('command')).toBeChecked()
    await expect(page.getByTestId('session-command')).toBeVisible()
    await expect(tab('command')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(tab('ssh')).toBeChecked()
    await expect(page.getByTestId('session-host')).toBeVisible()
    await expect(tab('ssh')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(tab('command')).toBeFocused()

    // With the mouse, the first field of the new type has the focus
    await tab('ssh').click()
    await expect(page.getByTestId('session-host')).toBeFocused()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('command: runs on this computer without a shell', async () => {
  const { app, page, errors } = await launch(tempUserData())
  try {
    await newSession(page, 'command')
    await expect(page.getByTestId('session-host')).toHaveCount(0)
    await page.getByTestId('session-command').fill('"unfinished')
    await page.getByTestId('session-save').click()
    await expect(page.getByText('A quotation mark in the command is not closed.')).toBeVisible()
    await page.getByTestId('session-command').fill(`"${process.execPath}" -e "console.log('started', process.argv[1])" "$HOME"`)
    await page.getByTestId('session-name').fill('Tool')
    await page.screenshot({ path: join(SHOTS, 'command-editor.png') })
    await page.getByTestId('session-save-connect').click()
    // Own command: no question; nothing is expanded
    await expect.poll(() => terminalText(page)).toContain('started $HOME')
    await expect.poll(() => terminalText(page)).toContain('The command has ended.')
    // On Windows, the console of the program clears the screen, so there is no header
    if (process.platform === 'win32') await expect(page.getByTestId('tab-header')).toHaveCount(0)
    else await expect(page.getByTestId('tab-header')).toContainText('Tool')
    await expect(page.getByTestId('tree-item-Tool').getByTestId('session-type-command')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('command of an imported session: runs only after it was shown and allowed', async () => {
  const line = `"${process.execPath}" -e "console.log('it', 'ran', process.pid)"`
  const ud = withSession('Tool', { protocol: 'command', host: 'localhost', command: line, commandImported: true })
  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Tool').dblclick()
    await expect(page.getByTestId('local-command-text')).toHaveText(line)
    await page.screenshot({ path: join(SHOTS, 'command-prompt.png') })
    await page.getByTestId('local-command-cancel').click()
    await expect(page.getByTestId('tab-notice')).toContainText('Cancelled')
    expect(await terminalText(page)).not.toContain('it ran')
    await expectTerminalFocus(page)
    await page.keyboard.press('Enter')
    await page.getByTestId('local-command-run').click()
    await expect.poll(() => terminalText(page)).toContain('it ran')
    await expect.poll(() => terminalText(page)).toContain('The command has ended.')
    // Allowed once: not asked again. The process ID tells the runs apart; the console of Windows clears the output of the first one.
    const lastRun = async (): Promise<string | undefined> => [...(await terminalText(page)).matchAll(/it ran (\d+)/g)].at(-1)?.[1]
    const first = await lastRun()
    await expectTerminalFocus(page)
    await page.keyboard.press('Enter')
    await expect
      .poll(async () => {
        const run = await lastRun()
        return run !== undefined && run !== first
      })
      .toBe(true)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('VNC: asks for the password, shows the screen and sends input', async () => {
  const server = await startFakeVnc({ types: [2], password: 'secret', initDelay: 500 })
  const ud = withSession('Reception PC', { protocol: 'vnc', port: server.port, color: 'blue' })
  const { app, page, errors } = await launch(ud)
  try {
    await page.evaluate(() => (globalThis as unknown as { linterm: { clipboard: { writeText(s: string): Promise<void> } } }).linterm.clipboard.writeText('from here'))
    await page.getByTestId('tree-item-Reception PC').dblclick()
    await page.getByTestId('prompt-password').fill('wrong')
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => server.failedLogins()).toBe(1)
    await expect(page.getByTestId('prompt-password')).toHaveValue('')
    await page.getByTestId('prompt-password').fill('secret')
    await page.getByTestId('prompt-submit').click()
    // The screen can get the focus before the server is ready; the text on the clipboard must still arrive
    await page.getByTestId('vnc-host').locator('canvas').focus()
    await expect(page.getByTestId('tab-type-vnc')).toBeVisible()
    await expect(page.getByTestId('vnc-overlay')).toHaveCount(0)
    await expect(page.getByTestId('unencrypted')).toBeVisible()
    const canvas = page.getByTestId('vnc-host').locator('canvas')
    // The picture of the server has arrived
    await expect.poll(() => canvas.evaluate((c) => [...(c as unknown as { getContext(type: '2d'): { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } } }).getContext('2d').getImageData(200, 150, 1, 1).data])).toEqual([230, 120, 40, 255])

    await canvas.click()
    await expect.poll(() => server.pointer.some((p) => p.buttons === 1)).toBe(true)
    await page.keyboard.press('a')
    await expect.poll(() => server.keys).toContain(97)
    await expect.poll(() => server.clipboard).toContain('from here')
    server.sendClipboard('from there')
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('from there')
    await page.getByTestId('send-ctrl-alt-del').click()
    await expect.poll(() => server.keys).toContain(0xffff)
    await page.screenshot({ path: join(SHOTS, 'vnc.png') })

    server.dropConnections()
    await expect(page.getByTestId('vnc-message')).toHaveText('VNC session ended.')
    await page.getByTestId('vnc-reconnect').click()
    await expect(page.getByTestId('prompt-password')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})

test('VNC: view only sends no input, and the editor saves the options', async () => {
  const server = await startFakeVnc({ types: [1] })
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  try {
    await newSession(page, 'vnc')
    await expect(page.getByTestId('session-port')).toHaveValue('5900')
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-options-display-toggle').click()
    await page.getByRole('switch').first().click()
    await page.screenshot({ path: join(SHOTS, 'vnc-editor.png') })
    await page.getByTestId('session-save-connect').click()
    await expect(page.getByTestId('tab-type-vnc')).toBeVisible()
    await page.getByTestId('vnc-host').locator('canvas').click()
    await page.keyboard.press('a')
    await page.waitForTimeout(300)
    expect(server.keys).toEqual([])
    expect(server.pointer).toEqual([])
    const saved = await readJsonFile<{ tree: { config: Record<string, unknown> }[] }>(join(ud, 'sessions.json'))
    expect(saved?.tree[0]?.config).toMatchObject({ protocol: 'vnc', vncViewOnly: true })
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
