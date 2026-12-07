import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { launch, SHOTS, tempUserData, terminalText } from './helpers'

test('file browser in the sidebar: switch between sessions and files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'linterm-sidebar-'))
  await fs.writeFile(join(root, 'hello.txt'), 'Hello from the server')
  const server = await startTestServer({ root, password: 'pw' })
  const ud = tempUserData()
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [{ id: 's1', kind: 'session', name: 'Server', config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    // Default: no switcher in the sidebar
    await expect(page.getByTestId('sidebar-view-files')).toHaveCount(0)

    // Move the file browser into the sidebar in the settings
    await page.getByTestId('sidebar').getByRole('button', { name: 'Settings' }).click()
    await page.getByTestId('settings-nav-files').click()
    await page.getByTestId('sftp-position-sidebar').click()
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByTestId('sidebar-view-files')).toBeVisible()

    // Without an SSH connection, the files view explains what to do
    await page.getByTestId('sidebar-view-files').click()
    await expect(page.getByTestId('sidebar-files-empty')).toBeVisible()
    await page.getByTestId('sidebar-view-sessions').click()

    await page.getByTestId('tree-item-Server').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')

    // The toolbar button opens the files in the sidebar, in place of the session tree
    await page.getByTestId('toggle-sftp').click()
    const sidebar = page.getByTestId('sidebar')
    await expect(sidebar.getByTestId('sftp-entry-hello.txt')).toBeVisible()
    await expect(page.getByTestId('tree-item-Server')).toHaveCount(0)
    await page.screenshot({ path: join(SHOTS, 'sftp-sidebar.png') })

    // Switch back to the sessions
    await page.getByTestId('sidebar-view-sessions').click()
    await expect(page.getByTestId('tree-item-Server')).toBeVisible()
    await expect(page.getByTestId('sftp-panel')).toHaveCount(0)

    // With the sidebar hidden, opening the files shows the sidebar again
    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    await page.getByTestId('toggle-sftp').click()
    await expect(sidebar.getByTestId('sftp-entry-hello.txt')).toBeVisible()

    // Setting is saved
    await expect
      .poll(async () => JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8').catch(() => '{}')).sftpPosition)
      .toBe('sidebar')
    expect(errors).toEqual([])
  } finally {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
})
