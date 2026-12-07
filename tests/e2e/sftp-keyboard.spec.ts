import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { launch, tempUserData, terminalText } from './helpers'

/** Names of the selected entries, in list order */
async function selectedNames(page: Page): Promise<string[]> {
  return page
    .getByTestId('sftp-list')
    .locator('[role="option"][aria-selected="true"]')
    .evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace(/^sftp-entry-/, '')))
}

test('file browser: keyboard navigation with arrow keys, Home/End, type-ahead, Enter and Backspace', async () => {
  const root = mkdtempSync(join(tmpdir(), 'linterm-keys-'))
  for (const d of ['backups', 'config', 'containers', 'docs']) await fs.mkdir(join(root, d))
  await fs.writeFile(join(root, 'docs', 'guide.md'), 'guide')
  await fs.writeFile(join(root, 'notes.txt'), 'notes')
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
    await page.getByTestId('tree-item-Server').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')
    await page.getByTestId('toggle-sftp').click()
    await expect(page.getByTestId('sftp-entry-notes.txt')).toBeVisible()

    // Arrow keys move the selection, Shift extends it
    await page.getByTestId('sftp-entry-backups').click()
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => selectedNames(page)).toEqual(['config'])
    await page.keyboard.press('Shift+ArrowDown')
    await expect.poll(() => selectedNames(page)).toEqual(['config', 'containers'])
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => selectedNames(page)).toEqual(['config'])
    await page.keyboard.press('End')
    await expect.poll(() => selectedNames(page)).toEqual(['notes.txt'])
    await page.keyboard.press('Home')
    await expect.poll(() => selectedNames(page)).toEqual(['backups'])

    // Type-ahead: a letter jumps to the first match, the same letter again to the next one
    await page.keyboard.press('d')
    await expect.poll(() => selectedNames(page)).toEqual(['docs'])
    await page.waitForTimeout(900)
    await page.keyboard.press('c')
    await expect.poll(() => selectedNames(page)).toEqual(['config'])
    await page.keyboard.press('c')
    await expect.poll(() => selectedNames(page)).toEqual(['containers'])
    // A longer prefix typed quickly
    await page.waitForTimeout(900)
    await page.keyboard.press('Home')
    await page.keyboard.type('conf')
    await expect.poll(() => selectedNames(page)).toEqual(['config'])
    await page.waitForTimeout(900)
    await page.keyboard.type('no')
    await expect.poll(() => selectedNames(page)).toEqual(['notes.txt'])

    // Enter opens the selected folder
    await page.waitForTimeout(900)
    await page.keyboard.press('d')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('sftp-entry-guide.md')).toBeVisible()

    // The ".." entry is reached with the arrow keys and highlighted, not selected
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('sftp-parent-entry')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => selectedNames(page)).toEqual(['guide.md'])
    await page.keyboard.press('ArrowUp')
    await expect(page.getByTestId('sftp-parent-entry')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Delete')
    await expect(page.getByTestId('confirm-ok')).toHaveCount(0)

    // Enter on ".." goes up and selects the folder we came from
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('sftp-entry-notes.txt')).toBeVisible()
    await expect.poll(() => selectedNames(page)).toEqual(['docs'])

    // Backspace goes up as well
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('sftp-entry-guide.md')).toBeVisible()
    await page.keyboard.press('Backspace')
    await expect(page.getByTestId('sftp-entry-notes.txt')).toBeVisible()
    await expect.poll(() => selectedNames(page)).toEqual(['docs'])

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
