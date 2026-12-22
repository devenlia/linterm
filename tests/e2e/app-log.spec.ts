import { mkdtempSync, promises as fs } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { launch, quitApp, readJsonFile, SHOTS, tempUserData, terminalText } from './helpers'

const PASSWORD = 'pw-Secret-4711'

test('application log: records connections without secrets and exports them redacted', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-applog-root-')), password: PASSWORD })
  const ud = tempUserData({ updateCheck: 'off', confirmCloseConnected: false })
  const config = { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 }
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: ['f1'],
      tree: [
        {
          id: 'f1',
          kind: 'folder',
          name: 'Customer Alpha',
          children: [{ id: 's1', kind: 'session', name: 'Payroll', config }]
        }
      ]
    })
  )
  const logFile = join(ud, 'logs', 'linterm.log')
  const exported = join(mkdtempSync(join(tmpdir(), 'linterm-applog-export-')), 'export.log')
  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('tree-item-Payroll')).toBeVisible()
    await page.getByTestId('tree-item-Payroll').dblclick()
    const hostKey = page.getByTestId('hostkey-accept')
    const password = page.getByTestId('prompt-password')
    await expect(hostKey.or(password)).toBeVisible()
    if (await hostKey.isVisible()) await hostKey.click()
    await password.fill(PASSWORD)
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')

    // The log has the start of the app and the connection with its host, but never the password
    await expect.poll(() => fs.readFile(logFile, 'utf8').catch(() => '')).toContain('"status":"ready"')
    const raw = await fs.readFile(logFile, 'utf8')
    expect(raw).toContain('LinTerm started')
    expect(raw).toContain('"host":"127.0.0.1"')
    expect(raw).not.toContain(PASSWORD)
    if (process.platform !== 'win32') expect((await fs.stat(logFile)).mode & 0o777).toBe(0o600)

    // Settings: the level and the export
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-logging').click()
    await expect(page.getByTestId('app-log-level')).toHaveValue('info')
    await page.getByTestId('app-log-level').selectOption('debug')
    await expect.poll(async () => (await readJsonFile<{ appLogLevel?: string }>(join(ud, 'settings.json')))?.appLogLevel).toBe('debug')
    await expect(page.getByText(join(ud, 'logs'))).toBeVisible()
    await page.getByTestId('settings-section-appLogs').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(SHOTS, 'app-log-settings.png') })

    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as unknown as typeof dialog.showSaveDialog
    }, exported)
    await page.getByTestId('app-log-export').click()
    await expect(page.getByText('Redacted logs exported.')).toBeVisible()
    // Debug entries are written from now on, e.g. the steps of a second connection
    expect(raw).not.toContain('Connection stage')
    await page.keyboard.press('Escape')
    await page.getByTestId('tree-item-Payroll').dblclick()
    await page.getByTestId('prompt-password').fill(PASSWORD)
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => fs.readFile(logFile, 'utf8')).toMatch(/"msg":"Connection stage".*"stage":"ready"/)
    expect(await fs.readFile(logFile, 'utf8')).not.toContain(PASSWORD)

    const text = await fs.readFile(exported, 'utf8')
    const [header, ...lines] = text.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
    expect(header).toMatchObject({ redacted: true, droppedLines: 0, settings: expect.objectContaining({ appLogLevel: 'debug' }) })
    const ready = lines.find((l) => (l.data as Record<string, unknown> | undefined)?.status === 'ready')
    expect(ready).toMatchObject({ scope: 'ssh', data: { host: '<host-1>', port: server.port } })
    for (const value of ['127.0.0.1', 'tester', 'Payroll', 'Customer Alpha', PASSWORD, ud, hostname(), ...(userInfo().username === 'root' ? [] : [userInfo().username])]) {
      expect(text, value).not.toContain(value)
    }
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
