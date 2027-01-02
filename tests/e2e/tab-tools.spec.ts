import { mkdtempSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startTestServer, type TestServerOptions } from '../support/testServer'
import { expect, expectTerminalFocus, launch as launchApp, quitApp, readJsonFile, SHOTS, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'
const reopenKeys = process.platform === 'darwin' ? 'Meta+Shift+T' : 'Control+Shift+Z'
/** No keys from the computer that runs the tests */
const SETTINGS = { updateCheck: 'off', agentUseSystem: false, agentTryDefaultKeys: false }

/** Waits until the app has started, because shortcuts have no effect before */
async function launch(dir: string): ReturnType<typeof launchApp> {
  const started = await launchApp(dir)
  await expect(started.page.locator('[data-testid="empty-state"], [data-testid="tab-strip"]').first()).toBeVisible()
  return started
}

const titles = (page: Page): Promise<(string | null)[]> =>
  page.locator('[data-testid="tab-strip"] [role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-title')))

async function choose(page: Page, title: string, item: string): Promise<void> {
  await page.locator(`[role="tab"][data-title="${title}"]`).click({ button: 'right' })
  await page.getByTestId(item).click()
  await expect(page.getByTestId('tab-context-menu')).toHaveCount(0)
}

const waitFor = (page: Page, index: number, text: string): Promise<void> => expect.poll(() => terminalText(page, index), { timeout: 10_000 }).toContain(text)

const startServer = (opts: Partial<TestServerOptions> = {}): ReturnType<typeof startTestServer> =>
  startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'pw', ...opts })

const session = (id: string, port: number): unknown => ({
  id,
  kind: 'session',
  name: id,
  config: { host: '127.0.0.1', port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 }
})

function withSessions(ids: string[], port: number, settings: Record<string, unknown> = {}): string {
  const dir = tempUserData({ ...SETTINGS, ...settings })
  writeFileSync(join(dir, 'sessions.json'), JSON.stringify({ version: 1, openFolders: [], tree: ids.map((id) => session(id, port)) }))
  return dir
}

async function openFromPalette(page: Page, query: string): Promise<void> {
  await page.keyboard.press(`${mod}+P`)
  await page.getByTestId('palette-input').fill(query)
  await page.keyboard.press('Enter')
}

async function login(page: Page, hostKey = false): Promise<void> {
  if (hostKey) await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
}

test('One-off connection, duplicate, rename, reconnect and reopen', async () => {
  const server = await startServer()
  const dir = tempUserData(SETTINGS)
  const { app, page, errors } = await launch(dir)
  const target = `tester@127.0.0.1:${server.port}`
  try {
    await openFromPalette(page, target)
    await login(page, true)
    await waitFor(page, 0, 'Welcome to the test server')

    // The duplicate is next to the tab and uses the same connection, without a new login
    await page.keyboard.press(`${mod}+L`)
    await expect(page.getByRole('tab')).toHaveCount(2)
    await choose(page, target, 'tab-duplicate')
    await waitFor(page, 2, 'Welcome to the test server')
    expect(await titles(page)).toEqual([target, `${target} (2)`, 'Local'])
    expect(server.connections()).toBe(1)

    // Rename; an empty name shows the original name again
    await choose(page, `${target} (2)`, 'tab-rename')
    await page.getByTestId('text-input').fill('Deploy')
    await page.getByTestId('text-ok').click()
    expect(await titles(page)).toEqual([target, 'Deploy', 'Local'])
    await choose(page, target, 'tab-rename')
    await page.getByTestId('text-ok').click()
    expect(await titles(page)).toEqual([target, 'Deploy', 'Local'])

    // Close and reopen: same place, name and connection
    await choose(page, 'Deploy', 'tab-close')
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByRole('tab')).toHaveCount(2)
    await page.keyboard.press(reopenKeys)
    await expect.poll(() => titles(page)).toEqual([target, 'Deploy', 'Local'])
    await waitFor(page, 2, 'Welcome to the test server')
    expect(server.connections()).toBe(1)

    // Reconnect asks first and renews the connection for both tabs
    await choose(page, target, 'tab-reconnect')
    await expect(page.getByText('The connection is used by 2 tabs.')).toBeVisible()
    await page.getByTestId('confirm-ok').click()
    await login(page)
    await expect.poll(async () => (await terminalText(page, 0)).split('Welcome').length, { timeout: 10_000 }).toBe(3)
    await expect.poll(async () => (await terminalText(page, 2)).split('Welcome').length, { timeout: 10_000 }).toBe(3)

    // Nothing was saved
    expect((await readJsonFile<{ tree: unknown[] }>(join(dir, 'sessions.json')))?.tree ?? []).toEqual([])
    expect(errors).toEqual([])
    await quitApp(app, page)
    const workspace = await readFile(join(dir, 'workspace.json'), 'utf8').catch(() => '')
    expect(workspace).not.toContain('127.0.0.1')
  } finally {
    await server.close()
  }
})

test('The number of a same-named tab stays visible when the name is cut off', async () => {
  const server = await startServer()
  const name = 'build-runner-for-continuous-integration-of-the-platform'
  const { app, page, errors } = await launch(withSessions([name], server.port))
  try {
    await openFromPalette(page, name)
    await login(page, true)
    await waitFor(page, 0, 'Welcome to the test server')
    await choose(page, name, 'tab-duplicate')
    await waitFor(page, 1, 'Welcome to the test server')
    expect(await titles(page)).toEqual([name, `${name} (2)`])

    const first = page.getByTestId('tab-0')
    const second = page.getByTestId('tab-1')
    await expect(first.getByTestId('tab-number')).toHaveCount(0)
    await expect(second.getByTestId('tab-number')).toHaveText('(2)')
    expect((await second.boundingBox())!.width).toBeCloseTo((await first.boundingBox())!.width, 0)
    expect(await second.getByTestId('tab-name').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    // The number ends before the close button, so it is not cut off
    const number = (await second.getByTestId('tab-number').boundingBox())!
    const close = (await second.getByTestId('tab-close-1').boundingBox())!
    expect(number.width).toBeGreaterThan(10)
    expect(number.x + number.width).toBeLessThanOrEqual(close.x)
    await page.screenshot({ path: join(SHOTS, 'tab-number.png') })
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})

for (const tabPosition of ['top', 'below'] as const) {
  test(`Tabs have the same width, close in a row and scroll or move to a list when they do not fit (tabs: ${tabPosition})`, async () => {
    const { app, page, errors } = await launch(tempUserData({ ...SETTINGS, confirmCloseConnected: false, tabPosition }))
    const tabs = page.getByTestId('tab-strip').getByRole('tab')
    const widths = (): Promise<number[]> => tabs.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
    const openTabs = async (count: number): Promise<void> => {
      for (let n = (await tabs.count()) + 1; n <= count; n++) {
        await page.keyboard.press(`${mod}+L`)
        await expect(tabs).toHaveCount(n)
      }
    }
    const sameWidth = async (): Promise<number> => {
      const all = await widths()
      expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(1)
      return all[0]!
    }
    try {
      // Space for two whole tabs also on small screens
      await expect(page.getByTestId('empty-state')).toBeVisible()
      await page.keyboard.press(`${mod}+B`)
      await expect(page.getByTestId('sidebar')).toHaveCount(0)
      await openTabs(2)
      expect(await sameWidth()).toBe(250)

      // Too many tabs: they keep a readable width and the bar scrolls
      await openTabs(9)
      expect(await sameWidth()).toBe(180)
      await page.screenshot({ path: join(SHOTS, 'tabs-scroll.png') })
      await expect(page.getByTestId('tab-scroll-right')).toBeDisabled()
      for (let i = 0; i < 4 && (await page.getByTestId('tab-scroll-left').isEnabled()); i++) {
        await page.getByTestId('tab-scroll-left').click()
        await page.waitForTimeout(500)
      }
      await expect(page.getByTestId('tab-scroll-left')).toBeDisabled()
      await expect(tabs.first()).toBeInViewport({ ratio: 1 })

      // A tab at the edge of the bar moves far enough into view for its corners, which are curved outwards
      const strip = (await page.getByTestId('tab-strip').boundingBox())!
      const right = async (i: number): Promise<number> => {
        const box = (await tabs.nth(i).boundingBox())!
        return box.x + box.width - (strip.x + strip.width)
      }
      let cut = 0
      while ((await right(cut)) <= 0) cut++
      await tabs.nth(cut).click({ position: { x: 5, y: 20 } })
      await expect.poll(() => right(cut)).toBeLessThanOrEqual(-8)
      await tabs.first().evaluate((el) => el.parentElement!.scrollTo({ left: 0 }))

      // The same place of the mouse closes one tab after the other, also when the rest would fit again
      await tabs.nth(1).hover()
      const button = (await page.getByTestId('tab-close-1').boundingBox())!
      for (let left = 8; left >= 3; left--) {
        await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
        await expect(tabs).toHaveCount(left)
        expect(await sameWidth()).toBe(180)
        await page.waitForTimeout(250)
      }
      await expect(page.getByTestId('tab-scroll')).toHaveCount(0)
      await page.mouse.move(button.x, button.y + 300)
      await expect.poll(async () => (await widths())[0]).toBeGreaterThan(200)

      // Setting: the tabs that do not fit are in a list
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
      await page.getByTestId('settings-nav-appearance').click()
      await page.getByRole('radio', { name: 'Drop-down list' }).click()
      await page.screenshot({ path: join(SHOTS, 'tabs-setting.png') })
      await page.getByRole('button', { name: 'Done' }).click()
      for (let n = 4; n <= 9; n++) await page.keyboard.press(`${mod}+L`)
      const more = page.getByTestId('tab-overflow')
      await expect.poll(async () => (await tabs.count()) + Number(await more.textContent())).toBe(9)
      expect(await sameWidth()).toBeGreaterThanOrEqual(180)
      // The new, active tab is visible although others are hidden
      await expect(page.getByTestId('tab-8')).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByTestId('tab-8')).toBeInViewport({ ratio: 1 })
      await expect(page.getByTestId('tab-7')).toHaveCount(0)
      await more.click()
      await page.screenshot({ path: join(SHOTS, 'tabs-list.png') })
      await page.getByTestId('menu-tab-7').click()
      await expect(page.getByTestId('tab-7')).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByTestId('tab-8')).toHaveCount(0)
      // Close a tab in the list
      await more.click()
      await page.getByTestId('menu-tab-close-8').click()
      await expect.poll(async () => (await tabs.count()) + Number(await more.textContent())).toBe(8)
      expect(errors).toEqual([])
    } finally {
      await quitApp(app, page)
    }
  })
}

test('Command palette lists the sessions used last first', async () => {
  const server = await startServer()
  const { app, page } = await launch(withSessions(['alpha', 'beta', 'gamma'], server.port))
  try {
    await openFromPalette(page, 'gamma')
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').press('Escape')
    await expect(page.getByTestId('prompt-password')).toHaveCount(0)
    await page.keyboard.press(`${mod}+P`)
    await expect(page.getByText('Recently used')).toBeVisible()
    await expect(page.locator('[data-index="0"]')).toContainText('gamma')
    // Not listed a second time under "Sessions"
    await expect(page.locator('[data-index]').filter({ hasText: 'gamma' })).toHaveCount(1)
    await page.screenshot({ path: join(SHOTS, 'palette-recent.png') })
    await page.keyboard.press('Escape')
    await quitApp(app, page)
  } finally {
    await server.close()
  }
})

for (const mode of ['pinned', 'all'] as const) {
  test(`Tabs from the last start: ${mode}`, async () => {
    const server = await startServer()
    const dir = withSessions(['alpha', 'beta'], server.port)
    try {
      const first = await launch(dir)
      await first.page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
      await first.page.getByTestId(`restore-${mode}`).click()
      await first.page.keyboard.press('Escape')
      await openFromPalette(first.page, 'alpha')
      await login(first.page, true)
      await waitFor(first.page, 0, 'Welcome')
      await openFromPalette(first.page, 'beta')
      await login(first.page)
      await waitFor(first.page, 1, 'Welcome')
      await choose(first.page, 'beta', 'tab-pin')
      await choose(first.page, 'beta', 'tab-rename')
      await first.page.getByTestId('text-input').fill('Always')
      await first.page.getByTestId('text-ok').click()
      await quitApp(first.app, first.page)

      const { app, page, errors } = await launch(dir)
      await expect.poll(() => titles(page)).toEqual(mode === 'pinned' ? ['Always'] : ['Always', 'alpha'])
      await expect(page.getByTestId('tab-0')).toHaveAttribute('data-pinned', 'true')
      // Nothing connects on its own
      await waitFor(page, 0, 'Not connected.')
      expect(server.connections()).toBe(0)
      await expect(page.getByTestId('tab-0').getByTestId('tab-disconnected')).toBeVisible()
      await page.getByTestId('tab-0').click()
      await expectTerminalFocus(page)
      await page.keyboard.press('Enter')
      await login(page)
      await waitFor(page, 0, 'Welcome')
      // Nothing to report: the tab shows the type of the session
      await expect(page.getByTestId('tab-0').getByTestId('tab-type-ssh')).toBeVisible()
      expect(errors).toEqual([])
      await quitApp(app, page)
    } finally {
      await server.close()
    }
  })
}

test('Pinned tabs are opened again without changing a setting', async () => {
  const dir = tempUserData()
  const first = await launch(dir)
  await first.page.getByTestId('empty-local').click()
  await expect(first.page.getByRole('tab')).toHaveCount(1)
  await choose(first.page, 'Local', 'tab-pin')
  await expect(first.page.getByTestId('tab-0')).toHaveAttribute('data-pinned', 'true')
  await quitApp(first.app, first.page)
  const { app, page } = await launch(dir)
  await expect.poll(() => titles(page)).toEqual(['Local'])
  await expect(page.getByTestId('tab-0')).toHaveAttribute('data-pinned', 'true')
  await quitApp(app, page)
})

test('Tabs are not saved while the setting is off', async () => {
  const dir = tempUserData({ ...SETTINGS, restoreTabs: 'off' })
  const first = await launch(dir)
  await first.page.getByTestId('empty-local').click()
  await expect(first.page.getByRole('tab')).toHaveCount(1)
  await quitApp(first.app, first.page)
  const { app, page } = await launch(dir)
  await expect(page.getByTestId('empty-state')).toBeVisible()
  expect((await readJsonFile<{ tabs: unknown }>(join(dir, 'workspace.json')))?.tabs ?? null).toBeNull()
  await quitApp(app, page)
})

test('Input for all terminals of a split view', async () => {
  const server = await startServer()
  const { app, page, errors } = await launch(withSessions(['alpha'], server.port))
  try {
    await openFromPalette(page, 'alpha')
    await login(page, true)
    await waitFor(page, 0, 'Welcome')
    await expect(page.getByTestId('toggle-broadcast')).toHaveCount(0)
    await page.keyboard.press(`${mod}+D`)
    await waitFor(page, 1, 'Welcome')
    // The header is dimmed together with the terminal, like the tab above it
    await expect(page.getByTestId('tab-header')).toBeVisible()
    const layer = (id: string): Promise<number> =>
      page.getByTestId(id).evaluate((el) => Number((globalThis as unknown as { getComputedStyle(e: unknown): { zIndex: string } }).getComputedStyle(el).zIndex) || 0)
    expect(await layer('dim-overlay')).toBeGreaterThan(await layer('tab-header'))
    await page.keyboard.press(`${mod}+E`)
    await waitFor(page, 2, 'Welcome')

    // The tabs of the other parts are as dark as their content
    const dimmed = page.locator('.tab-shape[data-active][data-dimmed]')
    await expect(dimmed).toHaveCount(2)
    // In a small window, the button is behind the one for more buttons
    if (await page.getByTestId('toolbar-more').isVisible()) await page.getByTestId('toolbar-more').click()
    await page.getByTestId('toggle-broadcast').click()
    await expect(dimmed).toHaveCount(0)
    await expect(page.getByTestId('broadcast-bar')).toContainText('3 terminals')
    await expect(page.getByTestId('broadcast-frame')).toHaveCount(3)
    await expectTerminalFocus(page, 2)
    await page.keyboard.type('echo everywhere')
    await page.keyboard.press('Enter')
    for (const i of [0, 1, 2]) await waitFor(page, i, '$ echo everywhere\neverywhere')
    await page.screenshot({ path: join(SHOTS, 'broadcast.png') })

    // Leave out the first terminal
    await page.getByTestId('broadcast-include').first().click()
    await expect(page.getByTestId('broadcast-frame')).toHaveCount(2)
    await expect(dimmed).toHaveCount(1)
    await page.locator('[data-testid^="pane-"]').nth(2).click()
    await expectTerminalFocus(page, 2)
    await page.keyboard.type('echo some')
    await page.keyboard.press('Enter')
    for (const i of [1, 2]) await waitFor(page, i, '$ echo some\nsome')
    expect(await terminalText(page, 0)).not.toContain('some\n')

    // Off again: only the active terminal
    await page.getByTestId('broadcast-stop').click()
    await expect(page.getByTestId('broadcast-bar')).toHaveCount(0)
    await page.locator('[data-testid^="pane-"]').nth(2).click()
    await expectTerminalFocus(page, 2)
    await page.keyboard.type('echo single')
    await page.keyboard.press('Enter')
    await waitFor(page, 2, '$ echo single\nsingle')
    expect(await terminalText(page, 1)).not.toContain('single')
    expect(errors).toEqual([])
    await quitApp(app, page)
  } finally {
    await server.close()
  }
})

test('A tab in the background shows new output until it is opened', async () => {
  test.skip(process.platform === 'win32', 'uses POSIX shell commands')
  const { app, page } = await launch(tempUserData())
  await page.getByTestId('empty-local').click()
  await expect.poll(async () => (await terminalText(page, 0)).trim(), { timeout: 10_000 }).not.toBe('')
  await expectTerminalFocus(page)
  await page.keyboard.type('sleep 3; echo done')
  await page.keyboard.press('Enter')
  await page.keyboard.press(`${mod}+L`)
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('tab-0')).not.toHaveAttribute('data-activity', 'true')
  await expect(page.getByTestId('tab-0')).toHaveAttribute('data-activity', 'true', { timeout: 10_000 })
  await page.getByTestId('tab-0').click()
  await expect(page.getByTestId('tab-0')).not.toHaveAttribute('data-activity', 'true')
  await quitApp(app, page)
})

test('Reconnecting never runs a finished action again', async () => {
  test.skip(process.platform === 'win32', 'needs a POSIX shell to emulate the remote host')
  const server = await startServer({ realExec: {} })
  const dir = withSessions(['alpha'], server.port)
  const counter = join(mkdtempSync(join(tmpdir(), 'linterm-count-')), 'runs')
  writeFileSync(join(dir, 'actions.json'), JSON.stringify({ version: 1, actions: [{ id: 'a1', name: 'Count', script: `#!/bin/sh\necho run >> '${counter}'\n` }] }))
  const { app, page } = await launch(dir)
  try {
    await openFromPalette(page, 'alpha')
    await login(page, true)
    await waitFor(page, 0, 'Welcome')
    await page.getByTestId('toolbar-actions').click()
    await page.getByTestId('toolbar-run-action-Count').click()
    await page.getByTestId('run-action-submit').click()
    await expect(page.getByTestId('action-state-ok')).toBeVisible()
    expect(await readFile(counter, 'utf8')).toBe('run\n')

    await choose(page, 'alpha', 'tab-reconnect')
    await page.getByTestId('confirm-ok').click()
    await login(page)
    await expect.poll(async () => (await terminalText(page, 0)).split('Welcome').length, { timeout: 10_000 }).toBe(3)
    await expect(page.getByTestId('action-state-ok')).toBeVisible()
    expect(await readFile(counter, 'utf8')).toBe('run\n')
    await quitApp(app, page)
  } finally {
    await server.close()
  }
})
