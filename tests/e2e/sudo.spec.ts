import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { launch, SHOTS, tempUserData, terminalText } from './helpers'

test('Dateibrowser: Keine Berechtigung → mit sudo erneut versuchen', async () => {
  const root = mkdtempSync(join(tmpdir(), 'linterm-sudo-'))
  const prot = join(root, 'geschuetzt')
  await fs.mkdir(prot)
  await fs.writeFile(join(prot, 'geheim.conf'), 'root-only')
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
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Willkommen')

    await page.getByTestId('toggle-sftp').click()
    await expect(page.getByTestId('sftp-entry-geschuetzt')).toBeVisible()
    await page.getByTestId('sftp-entry-geschuetzt').dblclick()

    // Rückfrage erscheint; falsches Passwort → Hinweis
    await expect(page.getByText('Mit sudo erneut versuchen?', { exact: false })).toBeVisible()
    await page.getByTestId('sudo-password').fill('falsch')
    await page.getByTestId('sudo-submit').click()
    await expect(page.getByText('sudo-Passwort falsch.')).toBeVisible()
    await page.getByTestId('sudo-password').fill('sudo-pw')
    await page.getByTestId('sudo-submit').click()

    // Ordner ist jetzt sichtbar, sudo-Abzeichen aktiv
    await expect(page.getByTestId('sftp-entry-geheim.conf')).toBeVisible()
    await expect(page.getByTestId('sudo-badge')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '16-sudo.png') })

    // sudo beenden → wieder normale Rechte → keine Berechtigung
    await page.getByTestId('sudo-badge').click()
    await expect(page.getByTestId('sudo-badge')).toHaveCount(0)
    await expect(page.getByText('Mit sudo erneut versuchen?', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(page.getByText('Keine Berechtigung.')).toBeVisible()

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
