import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { launch, SHOTS, tempUserData, terminalText } from './helpers'

const listLogs = async (dir: string): Promise<string[]> => (await fs.readdir(dir).catch(() => [] as string[])).sort()

/**
 * Types a command once the shell accepts input: the output of the server (e.g. its welcome text) can arrive
 * before the terminal is marked as connected and focused, and keys typed before that are not sent.
 */
async function run(page: Page, command: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (globalThis as unknown as { __linterm: { panes(): { state: string }[] } }).__linterm.panes().map((p) => p.state)))
    .toEqual(expect.arrayContaining(['live']))
  await expect
    .poll(() => page.evaluate(() => (globalThis as unknown as { __linterm: { panes(): { state: string }[] } }).__linterm.panes().every((p) => p.state === 'live')))
    .toBe(true)
  await expect(page.locator('textarea.xterm-helper-textarea:focus')).toHaveCount(1)
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

async function login(page: Page, name: string): Promise<void> {
  await page.getByTestId(`tree-item-${name}`).dblclick()
  const hostKey = page.getByTestId('hostkey-accept')
  const password = page.getByTestId('prompt-password')
  await expect(hostKey.or(password)).toBeVisible()
  if (await hostKey.isVisible()) await hostKey.click()
  await password.fill('pw')
  await page.getByTestId('prompt-submit').click()
}

test('session logs: all SSH sessions are logged when turned on, unless a session turns it off', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-log-root-')), password: 'pw' })
  const ud = tempUserData({ updateCheck: 'off', confirmCloseConnected: false })
  const config = { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 }
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        { id: 's1', kind: 'session', name: 'Web', config },
        { id: 's2', kind: 'session', name: 'Quiet', config: { ...config, sessionLog: 'off' } }
      ]
    })
  )
  const logDir = join(ud, 'session-logs')
  let first = ''
  const { app, page, errors } = await launch(ud)
  try {
    // Turn on logging for all SSH sessions, with time stamps (once the app is ready, or the shortcut gets lost)
    await expect(page.getByTestId('tree-item-Web')).toBeVisible()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-logging').click()
    await page.getByText('Log all SSH sessions').click()
    await page.getByText('Time stamp on every line').click()
    await expect(page.getByText(logDir)).toBeVisible()
    await page.getByTestId('settings-advanced-sessionLogs').click()
    await page.getByText('Maximum file size').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300) // switch animation
    await page.screenshot({ path: join(SHOTS, 'session-log-settings.png') })
    await page.getByRole('button', { name: 'Done' }).click()
    await expect
      .poll(async () => {
        const s = JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8')) as Record<string, unknown>
        return [s.sessionLog, s.sessionLogTimestamps]
      })
      .toEqual([true, true])

    await login(page, 'Web')
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')
    await run(page, 'echo hello-log')
    await expect.poll(() => terminalText(page)).toContain('hello-log\n')
    await run(page, 'exit')
    await expect.poll(() => terminalText(page)).toContain('Session ended.')

    // One plain text log with the session name, time stamps and no escape sequences
    await expect.poll(() => listLogs(logDir)).toHaveLength(1)
    const [name] = await listLogs(logDir)
    first = name!
    expect(name).toMatch(/^Web_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.log$/)
    await expect.poll(() => fs.readFile(join(logDir, name!), 'utf8')).toContain('Session log ended')
    const text = await fs.readFile(join(logDir, name!), 'utf8')
    const lines = text.trim().split('\n')
    expect(lines[0]).toMatch(new RegExp(`^=== LinTerm session log: Web \\(tester@127\\.0\\.0\\.1:${server.port}\\), started at `))
    const body = lines.slice(1, -1).map((l) => l.replace(/^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] /, ''))
    expect(body).toEqual(['Welcome to the test server', '$ echo hello-log', 'hello-log', '$ exit', 'logout'])
    expect(lines.slice(1, -1).every((l) => /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] /.test(l))).toBe(true)
    expect(text).not.toContain('\x1b')
    if (process.platform !== 'win32') expect((await fs.stat(join(logDir, name!))).mode & 0o777).toBe(0o600)

    // The session that turns logging off writes no log
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tab-0')).toHaveCount(0)
    await login(page, 'Quiet')
    await expect.poll(() => terminalText(page, 0), { timeout: 10_000 }).toContain('Welcome')
    await run(page, 'echo quiet')
    await expect.poll(() => terminalText(page, 0)).toContain('quiet\n')
    expect(await listLogs(logDir)).toEqual([name])

    // The session editor shows the override
    await page.getByTestId('tree-item-Quiet').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit …' }).click()
    await page.getByTestId('session-log-mode').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('session-log-mode')).toHaveValue('off')
    await expect(page.getByTestId('session-log-mode').locator('option[value="default"]')).toHaveText('As in the settings: log')
    await expect(page.getByTestId('session-options-log')).toContainText('Customized')
    await expect(page.getByTestId('inherit-hint')).toContainText('Settings: Log')
    await page.screenshot({ path: join(SHOTS, 'session-log-editor.png') })
    await page.getByTestId('session-log-mode').selectOption('default')
    await page.getByTestId('session-save').click()
    await expect
      .poll(async () => {
        const tree = (JSON.parse(await fs.readFile(join(ud, 'sessions.json'), 'utf8')) as { tree: { name: string; config: Record<string, unknown> }[] }).tree
        return tree.find((n) => n.name === 'Quiet')?.config.sessionLog ?? 'default'
      })
      .toBe('default')

    // Quitting the app with a logged session still running finishes the log
    await login(page, 'Web')
    await expect.poll(() => listLogs(logDir)).toHaveLength(2)
    await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toContain('Welcome')
    await run(page, 'echo before-quit')
    await expect.poll(() => terminalText(page, 1)).toContain('before-quit\n')
    expect(errors).toEqual([])
  } finally {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
  const second = (await listLogs(logDir)).find((n) => n !== first)!
  const text = await fs.readFile(join(logDir, second), 'utf8')
  expect(text).toContain('$ echo before-quit')
  expect(text).toMatch(/=== Session log ended at [^\n]+ ===\n$/)
})
