import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTestServer, type TestServer } from '../support/testServer'
import { expect, expectTerminalFocus, launch, quitApp, readJsonFile, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'

let server: TestServer

test.beforeAll(async () => {
  server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'pw' })
})

test.afterAll(async () => {
  await server?.close()
})

async function userDataWithSessions(workspace?: unknown, settings: Record<string, unknown> = {}): Promise<string> {
  const ud = tempUserData({ updateCheck: 'off', ...settings })
  const session = (id: string, name: string) => ({
    id,
    kind: 'session',
    name,
    config: { protocol: 'ssh', host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password' }
  })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: ['f'],
      tree: [{ id: 'f', kind: 'folder', name: 'Lab', children: [session('a', 'alpha'), session('b', 'beta')] }, session('c', 'gamma')]
    })
  )
  if (workspace) await fs.writeFile(join(ud, 'workspace.json'), JSON.stringify(workspace))
  return ud
}

test('login: shown in the tab, other tabs stay usable, the next waiting login follows', async () => {
  const { app, page, errors } = await launch(await userDataWithSessions())
  const form = page.getByTestId('login-form')

  // The host key is a decision about trust and stays a dialog
  await page.getByTestId('tree-item-alpha').dblclick()
  await page.getByTestId('hostkey-accept').click()
  await expect(form).toBeVisible()
  await expect(page.getByTestId('prompt-password')).toBeFocused()
  await expect(page.getByTestId('tab-0').getByTestId('tab-login')).toBeVisible()

  // Another terminal can be used while the login waits, and keeps the keyboard
  await page.keyboard.press(`${mod}+L`)
  await expectTerminalFocus(page, 1)
  await expect(form).toBeHidden()
  await page.keyboard.type('echo still-$((40+2))')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page, 1)).toContain('still-42')

  // A second connection also waits
  await page.getByTestId('tree-item-beta').dblclick()
  await expect(page.getByTestId('tab-login')).toHaveCount(2)

  // Back in the first tab the form has the focus; after the login, the next waiting tab opens
  await page.getByTestId('tab-0').click()
  await expect(page.getByTestId('prompt-password').and(page.locator(':focus'))).toBeVisible()
  await page.keyboard.type('pw')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('tab-2')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('tab-login')).toHaveCount(1)
  await expect(page.getByTestId('prompt-password')).toBeFocused()

  // An incorrect password asks again in the same place, Escape cancels
  await page.keyboard.type('incorrect')
  await page.keyboard.press('Enter')
  await expect(form).toContainText('Login failed')
  await expect(page.getByTestId('prompt-password')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(page.getByTestId('tab-login')).toHaveCount(0)

  // The palette marks the connected session
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+p' : 'Control+Shift+P')
  await expect(page.getByRole('dialog').getByRole('button').filter({ hasText: 'alpha' })).toContainText('Connected')
  await expect(page.getByRole('dialog').getByRole('button').filter({ hasText: 'beta' })).not.toContainText('Connected')
  await page.keyboard.press('Escape')

  expect(errors).toEqual([])
  await quitApp(app, page)
})

test('start page: search, recently used sessions with time and folder; sidebar slides out and in', async () => {
  const ud = await userDataWithSessions({ version: 1, tabs: [], recent: ['b', 'gone', 'c'], recentAt: { b: Date.now() - 5 * 60_000 } })
  const { app, page, errors } = await launch(ud)
  const rows = page.getByTestId('empty-sessions').getByRole('button')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('beta')
  await expect(rows.nth(0)).toContainText('Lab')
  await expect(rows.nth(0)).toContainText('5 minutes ago')
  await expect(rows.nth(1)).toContainText('gamma')

  await page.getByTestId('empty-search').click()
  await expect(page.getByTestId('palette-input')).toBeFocused()
  await page.keyboard.press('Escape')

  // Hiding and showing the sidebar ends in a clean state also when it is switched quickly
  const toggle = process.platform === 'darwin' ? 'Meta+b' : 'Control+Shift+B'
  await page.keyboard.press(toggle)
  await expect(page.getByTestId('sidebar')).toHaveCount(0)
  await page.keyboard.press(toggle)
  await page.keyboard.press(toggle)
  await page.keyboard.press(toggle)
  await expect(page.getByTestId('tree-item-gamma')).toBeVisible()

  await rows.nth(1).click()
  await expect(page.getByTestId('hostkey-accept')).toBeVisible()
  await expect
    .poll(async () => (await readJsonFile<{ recentAt?: Record<string, number> }>(join(ud, 'workspace.json')))?.recentAt?.c ?? 0)
    .toBeGreaterThan(0)
  expect(errors).toEqual([])
  await page.keyboard.press('Escape')
  await quitApp(app, page)
})

test('session header: stays above the output after the login, scrolls away and disappears when the screen is cleared', async () => {
  const ud = await userDataWithSessions()
  const { app, page, errors } = await launch(ud)
  const header = page.getByTestId('tab-header')

  await page.getByTestId('tree-item-alpha').dblclick()
  await page.getByTestId('hostkey-accept').click()
  await expect(header).toHaveAttribute('data-state', 'login')
  // The header continues the color of the tab itself
  await expect(page.getByTestId('tab-glow')).toHaveCount(0)
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await expect(header).toHaveAttribute('data-state', 'ready')
  await expect(header).toContainText('alpha')
  await expect(header).toContainText('tester@127.0.0.1')
  await expect(header).toContainText('Lab')
  await expect(page.getByTestId('tab-header-shortcuts')).toContainText('Files')
  // It replaces the messages of the connection attempt; the output of the server follows below its blank lines
  await expect.poll(() => terminalText(page)).toMatch(/^\n{3,}Welcome to the test server/)
  await expectTerminalFocus(page)

  // Output moves it out of view, scrolling back shows it again
  const enter = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) await page.keyboard.press('Enter')
  }
  await enter(60)
  await expect(header).toHaveCount(0)
  await expect(page.getByTestId('tab-glow')).toBeVisible()
  await page.keyboard.press('Shift+PageUp')
  await page.keyboard.press('Shift+PageUp')
  await page.keyboard.press('Shift+PageUp')
  await expect(header).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(header).toHaveCount(0)

  // Another terminal of the same connection starts without a header
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+d' : 'Control+Shift+D')
  await expect.poll(() => terminalText(page, 1)).toContain('Welcome')
  await expect(header).toHaveCount(0)

  // "clear" on the server removes it for good
  await page.getByTestId('tree-item-beta').dblclick()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await expect(header).toHaveAttribute('data-state', 'ready')
  await expect.poll(() => terminalText(page, 2)).toContain('Welcome')
  await expectTerminalFocus(page, 2)
  await page.keyboard.type('clear')
  await page.keyboard.press('Enter')
  await expect(header).toHaveCount(0)
  await expect.poll(() => terminalText(page, 2)).not.toContain('Welcome')

  expect(errors).toEqual([])
  await quitApp(app, page)
})

test('session header can be turned off', async () => {
  const ud = await userDataWithSessions()
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', showTabHeader: false }))
  const { app, page } = await launch(ud)
  await page.getByTestId('tree-item-alpha').dblclick()
  await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await expect.poll(() => terminalText(page)).toContain('Welcome')
  await expect.poll(() => terminalText(page)).toContain('Connecting to tester@127.0.0.1')
  expect(await terminalText(page)).toContain('Encryption negotiated')
  await expect(page.getByTestId('tab-header')).toHaveCount(0)
  // The color of the tab runs out below it, over the whole width of the terminal
  const glow = (await page.getByTestId('tab-glow').boundingBox())!
  expect(glow.width).toBeCloseTo((await page.getByTestId('group').boundingBox())!.width, 0)
  await quitApp(app, page)
})

for (const tabPosition of ['top', 'below'] as const) {
  test(`session header: the color starts at the tab, also after the tab was dragged (tabs: ${tabPosition})`, async () => {
    const { app, page, errors } = await launch(await userDataWithSessions(undefined, { tabPosition }))
    // The app takes shortcuts only after it has started
    await expect(page.getByTestId('empty-state')).toBeVisible()
    await page.keyboard.press(`${mod}+L`)
    await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'Local')
    await page.getByTestId('tree-item-alpha').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    const header = page.getByTestId('tab-header')
    await expect(header).toHaveAttribute('data-state', 'ready')

    const tab = page.locator('[role="tab"][data-title="alpha"]')
    const offset = async (): Promise<number> => {
      const box = (await tab.boundingBox())!
      const x = await header.evaluate((el) => {
        const style = (globalThis as unknown as { getComputedStyle(e: unknown): { getPropertyValue(name: string): string } }).getComputedStyle(el)
        return parseFloat(style.getPropertyValue('--tab-x'))
      })
      return Math.abs((await header.boundingBox())!.x + x - (box.x + box.width / 2))
    }
    const drag = async (x: number, y: number): Promise<void> => {
      // The tab may still glide to its place after the last move
      await tab.evaluate(async (el) => {
        const animated = el as unknown as { getAnimations(): { finished: Promise<unknown> }[] }
        await Promise.allSettled(animated.getAnimations().map((a) => a.finished))
      })
      const box = (await tab.boundingBox())!
      await page.mouse.move(box.x + 30, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + 45, box.y + box.height / 2 + 6, { steps: 3 })
      await page.mouse.move(x, y, { steps: 8 })
      await page.mouse.up()
    }
    await expect.poll(offset).toBeLessThan(2)

    // To the start of the tab bar, which shows both tabs without the sidebar also on small screens
    await page.keyboard.press(`${mod}+B`)
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await expect.poll(offset).toBeLessThan(2)
    const first = (await page.getByTestId('tab-0').boundingBox())!
    await drag(first.x + 4, first.y + first.height / 2)
    await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'alpha')
    await expect.poll(offset).toBeLessThan(2)

    // Into a new group on the right: the header moves along
    const body = (await page.locator('[data-group-body]').first().boundingBox())!
    await drag(body.x + body.width - 20, body.y + body.height / 2)
    await expect(page.getByTestId('group')).toHaveCount(2)
    await expect(header).toContainText('alpha')
    await expect.poll(offset).toBeLessThan(2)

    expect(errors).toEqual([])
    await quitApp(app, page)
  })
}
