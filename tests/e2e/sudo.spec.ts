import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hasGnuFind } from '../support/platform'
import { startTestServer } from '../support/testServer'
import { expect, launch, SHOTS, tempUserData, terminalText, test } from './helpers'

// The test server emulates a Linux host through a local POSIX shell with GNU find and stat (not on Windows or macOS)
test.skip(!hasGnuFind, 'needs a POSIX shell with GNU find to emulate the remote host')

test('Dateibrowser: Keine Berechtigung → mit sudo erneut versuchen', async () => {
  const root = mkdtempSync(join(tmpdir(), 'linterm-sudo-'))
  const prot = join(root, 'protected')
  await fs.mkdir(prot)
  await fs.writeFile(join(prot, 'secret.conf'), 'root-only')
  const server = await startTestServer({ root, password: 'pw', realPaths: true, protectedPaths: [prot], sudoPassword: 'sudo-pw' })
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
    await page.getByTestId('tree-item-Server').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')

    await page.getByTestId('toggle-sftp').click()
    await expect(page.getByTestId('sftp-entry-protected')).toBeVisible()
    await page.getByTestId('sftp-entry-protected').dblclick()

    // The warning names the risks first; cancelling it keeps normal rights
    await expect(page.getByTestId('sudo-warning')).toBeVisible()
    await expect(page.getByText('including system files', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByTestId('sudo-warning')).toHaveCount(0)
    await expect(page.getByText('Try again with sudo?', { exact: false })).toHaveCount(0)
    await expect(page.getByText('Permission denied.')).toBeVisible()

    // Accept it and turn it off for good
    await page.getByTestId('sftp-entry-protected').dblclick()
    await expect(page.getByTestId('sudo-warning')).toBeVisible()
    await page.getByTestId('sudo-warning').getByText('Do not show this warning again').click()
    await page.getByTestId('sudo-warning-accept').click()

    // Rückfrage erscheint; falsches Passwort → Hinweis
    await expect(page.getByText('Try again with sudo?', { exact: false })).toBeVisible()
    await page.getByTestId('sudo-password').fill('falsch')
    await page.getByTestId('sudo-submit').click()
    await expect(page.getByText('Incorrect sudo password.')).toBeVisible()
    await page.getByTestId('sudo-password').fill('sudo-pw')
    await page.getByTestId('sudo-submit').click()

    // Ordner ist jetzt sichtbar, sudo-Abzeichen aktiv
    await expect(page.getByTestId('sftp-entry-secret.conf')).toBeVisible()
    await expect(page.getByTestId('sudo-badge')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '16-sudo.png') })

    // Ending sudo mode inside the protected folder shows that it is not accessible, without asking for sudo again
    await page.getByTestId('sudo-badge').click()
    await expect(page.getByTestId('sudo-badge')).toHaveCount(0)
    await expect(page.getByTestId('sftp-denied')).toBeVisible()
    await expect(page.getByTestId('sftp-entry-secret.conf')).toHaveCount(0)
    await expect(page.getByText('Try again with sudo?', { exact: false })).toHaveCount(0)
    await expect(page.getByTestId('sudo-warning')).toHaveCount(0)

    // Sudo mode can be enabled again from there (the warning stays off); cancelling keeps the state
    await page.getByTestId('sftp-denied-sudo').click()
    await expect(page.getByText('Try again with sudo?', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByTestId('sftp-denied')).toBeVisible()

    // Going to the parent folder works without sudo
    await page.getByTestId('sftp-denied').getByRole('button', { name: 'Parent folder' }).click()
    await expect(page.getByTestId('sftp-entry-protected')).toBeVisible()
    await expect(page.getByTestId('sftp-denied')).toHaveCount(0)

    // The warning can be turned back on in the settings
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-files').click()
    const warnSwitch = page.getByRole('switch', { name: /Warn before sudo mode/ })
    await expect(warnSwitch).toHaveAttribute('aria-checked', 'false')
    await warnSwitch.click()
    await expect(warnSwitch).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('button', { name: 'Done' }).click()
    await expect
      .poll(async () => JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8').catch(() => '{}')).sudoWarning)
      .toBe(true)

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
