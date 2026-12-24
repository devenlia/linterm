import { mkdtempSync, writeFileSync } from 'node:fs'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTestServer, type TestServer } from '../support/testServer'
import { expect, expectTerminalFocus, launch, quitApp, SHOTS, tempUserData, terminalText, test } from './helpers'

/** Port that nothing listens on */
async function freePort(): Promise<number> {
  const server = net.createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

function userData(port: number, settings = {}): string {
  const ud = tempUserData({ updateCheck: 'off', ...settings })
  const config = { protocol: 'ssh', host: '127.0.0.1', port, username: 'tester', auth: 'password', color: 'orange' }
  writeFileSync(join(ud, 'sessions.json'), JSON.stringify({ version: 1, openFolders: [], tree: [{ id: 'a', kind: 'session', name: 'alpha', config }] }))
  return ud
}

const count = (text: string, part: string): number => text.split(part).length - 1

test('failed connection: message in the header, tips on request, retry in the same place, cancel', async () => {
  const port = await freePort()
  const { app, page, errors } = await launch(userData(port))
  const header = page.getByTestId('tab-header')
  const notice = page.getByTestId('tab-notice')

  await page.getByTestId('tree-item-alpha').dblclick()
  await expect(header).toHaveAttribute('data-state', 'failed')
  await expect(header).toContainText('alpha')
  await expect(notice).toContainText(`Connection to 127.0.0.1:${port} was refused.`)
  await expect(notice).not.toContainText('Verify')
  await expect(notice).not.toContainText('attempts')
  await expectTerminalFocus(page)

  // The tips open below the message, and the keyboard stays with the terminal
  await page.getByTestId('notice-tips').click()
  await expect(notice).toContainText(`Verify that an SSH server is running on port ${port}.`)
  await expectTerminalFocus(page)
  await page.screenshot({ path: join(SHOTS, 'connection-error.png') })

  // Further attempts replace the message
  await page.keyboard.press('Enter')
  await expect(notice).toContainText('2 attempts')
  await page.getByTestId('notice-retry').click()
  await expect(notice).toContainText('3 attempts')
  await expect(notice).toHaveCount(1)
  expect(count(await terminalText(page), 'Connecting to')).toBe(1)

  // A server that accepts the connection but does not answer
  const sockets: net.Socket[] = []
  const silent = net.createServer((s) => void sockets.push(s.on('error', () => undefined))).listen(port, '127.0.0.1')
  await expectTerminalFocus(page)
  await page.keyboard.press('Enter')
  await expect(notice).toHaveAttribute('data-kind', 'retrying')
  await expect(notice).toContainText('Attempt 4')
  await expect.poll(() => sockets.length).toBe(1)
  await page.keyboard.press('Escape')
  await expect(notice).toHaveAttribute('data-kind', 'cancelled')
  await expect(page.getByTestId('tab-0')).toBeVisible()
  for (const s of sockets) s.destroy()
  await new Promise((resolve) => silent.close(resolve))

  // Esc closes the tab
  await expectTerminalFocus(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('tab-0')).toHaveCount(0)
  await expect(notice).toHaveCount(0)

  expect(errors).toEqual([])
  await quitApp(app, page)
})

test('lost connection: bar below the output, which stays visible; works without the session header', async () => {
  const server: TestServer = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'pw' })
  const { app, page, errors } = await launch(userData(server.port, { showTabHeader: false }))
  const notice = page.getByTestId('tab-notice')
  const login = async (): Promise<void> => {
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
  }

  await page.getByTestId('tree-item-alpha').dblclick()
  await page.getByTestId('hostkey-accept').click()
  await login()
  await expect.poll(() => terminalText(page)).toContain('Welcome to the test server')

  server.dropAll()
  await expect(notice).toHaveAttribute('data-kind', 'lost')
  await expect(page.getByTestId('tab-header')).toHaveCount(0)
  // The terminal ends above the bar, as soon as it has been fitted to the smaller space
  await expect
    .poll(async () => {
      const bar = (await notice.boundingBox())!
      const screen = (await page.locator('.xterm-screen').boundingBox())!
      return bar.y - (screen.y + screen.height)
    })
    .toBeGreaterThanOrEqual(0)
  await page.screenshot({ path: join(SHOTS, 'connection-lost.png') })

  // Reconnecting keeps the output
  await expectTerminalFocus(page)
  await page.keyboard.press('Enter')
  await login()
  await expect(notice).toHaveCount(0)
  await expect.poll(async () => count(await terminalText(page), 'Welcome to the test server')).toBe(2)

  // Failed attempts only change the bar
  server.dropAll()
  await server.close()
  await expect(notice).toHaveAttribute('data-kind', 'lost')
  for (const attempts of ['refused', '2 attempts', '3 attempts']) {
    await expectTerminalFocus(page)
    await page.keyboard.press('Enter')
    await expect(notice).toContainText(attempts)
  }
  const text = await terminalText(page)
  expect(count(text, 'Welcome to the test server')).toBe(2)
  expect(count(text, 'refused')).toBe(0)
  // The first connection and one line for each lost connection
  expect(count(text, 'Connecting to')).toBe(3)

  expect(errors).toEqual([])
  await quitApp(app, page)
})
