import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { expect, launch, SHOTS, tempUserData, terminalText, test } from './helpers'

const TOOLS = ['parent', 'home', 'refresh', 'hidden', 'mkdir', 'upload']

async function setup(settings: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'linterm-browser-'))
  await fs.mkdir(join(root, 'docs', 'sub'), { recursive: true })
  await fs.writeFile(join(root, 'docs', 'notes.txt'), 'notes')
  const server = await startTestServer({ root, password: 'pw' })
  const ud = tempUserData({ updateCheck: 'off', ...settings })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [{ id: 's1', kind: 'session', name: 'Server', config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  const { app, page, errors } = await launch(ud)
  await page.getByTestId('tree-item-Server').dblclick()
  await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')
  await page.getByTestId('toggle-sftp').click()
  await expect(page.getByTestId('sftp-entry-docs')).toBeVisible()
  const close = async (): Promise<void> => {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
  return { app, page, errors, close, ud, root }
}

/** Every toolbar action is either a visible button inside the panel or an entry in the "More actions" menu. */
async function expectAllToolsReachable(page: Page): Promise<void> {
  const panel = await page.getByTestId('sftp-panel').boundingBox()
  expect(panel).not.toBeNull()
  const inside = async (testId: string): Promise<void> => {
    const box = await page.getByTestId('sftp-panel').getByTestId(testId).boundingBox()
    expect(box, testId).not.toBeNull()
    expect(box!.x, testId).toBeGreaterThanOrEqual(panel!.x)
    expect(box!.x + box!.width, testId).toBeLessThanOrEqual(panel!.x + panel!.width + 0.5)
  }
  await inside('sftp-toolbar')
  const shown: string[] = []
  for (const id of TOOLS) {
    if ((await page.getByTestId(`sftp-tool-${id}`).count()) > 0) {
      await inside(`sftp-tool-${id}`)
      shown.push(id)
    }
  }
  const closeButton = page.getByTestId('sftp-toolbar').getByRole('button', { name: 'Close' })
  const closeBox = await closeButton.boundingBox()
  expect(closeBox!.x + closeBox!.width).toBeLessThanOrEqual(panel!.x + panel!.width + 0.5)

  const hidden = TOOLS.filter((id) => !shown.includes(id))
  expect(hidden.length, 'a narrow panel moves some buttons into the menu').toBeGreaterThan(0)
  await inside('sftp-tool-more')
  await page.getByTestId('sftp-tool-more').click()
  for (const id of hidden) await expect(page.getByTestId(`sftp-menu-${id}`)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(`sftp-menu-${hidden[0]}`)).toHaveCount(0)
}

test('file browser: toolbar buttons stay reachable in a narrow panel on the right', async () => {
  const { page, errors, close, ud } = await setup({ sftpWidth: 220 })
  try {
    await expectAllToolsReachable(page)
    await page.screenshot({ path: join(SHOTS, 'sftp-narrow.png') })

    // Actions in the menu work
    await page.getByTestId('sftp-tool-more').click()
    await page.getByTestId('sftp-menu-hidden').click()
    await expect
      .poll(async () => JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8').catch(() => '{}')).showHiddenFiles)
      .toBe(true)

    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('file browser: toolbar buttons stay reachable in a narrow sidebar', async () => {
  const { page, errors, close } = await setup({ sftpPosition: 'sidebar', sidebarWidth: 180 })
  try {
    await expect(page.getByTestId('sidebar').getByTestId('sftp-panel')).toBeVisible()
    await expectAllToolsReachable(page)
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('file browser: ".." entry opens the parent folder and is never selected', async () => {
  const { page, errors, close } = await setup({})
  try {
    // Not shown in the root folder
    await expect(page.getByTestId('sftp-parent-entry')).toHaveCount(0)

    await page.getByTestId('sftp-entry-docs').dblclick()
    await expect(page.getByTestId('sftp-entry-notes.txt')).toBeVisible()
    const parent = page.getByTestId('sftp-parent-entry')
    await expect(parent).toBeVisible()
    // It is the first row of the list
    const parentBox = await parent.boundingBox()
    const subBox = await page.getByTestId('sftp-entry-sub').boundingBox()
    expect(parentBox!.y).toBeLessThan(subBox!.y)

    // Selecting it does not offer delete or rename
    await parent.click()
    await page.keyboard.press('Delete')
    await page.keyboard.press('F2')
    await expect(page.getByTestId('confirm-ok')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Select all does not include it
    await page.getByTestId('sftp-entry-notes.txt').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await expect(page.getByText('Delete 2 items?')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()

    // Double-click opens the parent folder
    await parent.dblclick()
    await expect(page.getByTestId('sftp-entry-docs')).toBeVisible()
    await expect(page.getByTestId('sftp-parent-entry')).toHaveCount(0)

    // Enter on the highlighted ".." does the same
    await page.getByTestId('sftp-entry-docs').dblclick()
    await expect(page.getByTestId('sftp-entry-notes.txt')).toBeVisible()
    await page.getByTestId('sftp-parent-entry').click()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('sftp-entry-docs')).toBeVisible()

    // The toolbar button still works
    await page.getByTestId('sftp-entry-docs').dblclick()
    await expect(page.getByTestId('sftp-entry-notes.txt')).toBeVisible()
    await page.getByTestId('sftp-tool-parent').click()
    await expect(page.getByTestId('sftp-entry-docs')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('file browser: columns sort the list, the path can be typed, and the bar at the bottom acts on the selection', async () => {
  const { page, errors, close, root } = await setup({ sftpWidth: 340 })
  try {
    const names = (): Promise<string[]> => page.locator('[data-testid^="sftp-entry-"]').evaluateAll((rows) => rows.map((r) => (r as unknown as { dataset: { testid: string } }).dataset.testid.slice(11)))
    await fs.writeFile(join(root, 'docs', 'big.log'), 'x'.repeat(5000))
    await fs.utimes(join(root, 'docs', 'big.log'), new Date(2020, 1, 1), new Date(2020, 1, 1))

    // The pencil opens the field for the path
    await page.getByTestId('edit-path').click()
    const input = page.getByRole('textbox', { name: 'Folder path' })
    await input.fill('/docs')
    await input.press('Enter')
    await expect.poll(names).toEqual(['sub', 'big.log', 'notes.txt'])
    await expect(page.getByTestId('sftp-summary')).toHaveText('Folders: 1 · Files: 2')
    await expect(page.getByTestId('sftp-entry-notes.txt')).toContainText('today')
    await expect(page.getByTestId('sftp-entry-big.log')).toContainText('2020')
    await expect(page.getByTestId('sftp-entry-big.log').locator('svg')).toHaveAttribute('data-kind', 'log')

    // Folders stay first
    const panel = page.getByTestId('sftp-panel')
    await panel.getByRole('button', { name: 'Name' }).click()
    await expect.poll(names).toEqual(['sub', 'notes.txt', 'big.log'])
    await panel.getByRole('button', { name: 'Size' }).click()
    await expect.poll(names).toEqual(['sub', 'big.log', 'notes.txt'])
    await panel.getByRole('button', { name: 'Modified' }).click()
    await expect.poll(names).toEqual(['sub', 'notes.txt', 'big.log'])

    await page.getByTestId('sftp-entry-big.log').click()
    await expect(page.getByTestId('sftp-summary')).toContainText('1 selected · 4.9 KB')
    await page.screenshot({ path: join(SHOTS, 'sftp-selection.png') })
    await page.getByTestId('sftp-selection-more').click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await page.getByRole('dialog').getByRole('textbox').fill('old.log')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('sftp-entry-old.log')).toBeVisible()
    await page.getByTestId('sftp-entry-old.log').click()
    await page.getByTestId('sftp-selection-delete').click()
    await page.getByTestId('confirm-ok').click()
    await expect.poll(names).toEqual(['sub', 'notes.txt'])

    // Refreshing while a folder is being opened does not cancel opening it
    await page.getByTestId('sftp-entry-sub').dblclick()
    await page.getByTestId('sftp-tool-refresh').click()
    await expect(page.getByTestId('sftp-summary')).toHaveText('Folders: 0 · Files: 0')

    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('file browser: several transfers are shown as a sum that opens into a list', async () => {
  const { app, page, errors, close, root } = await setup({ sftpWidth: 340 })
  try {
    const local = mkdtempSync(join(tmpdir(), 'linterm-upload-'))
    const files = await Promise.all(
      ['one.txt', 'two.txt'].map(async (name) => {
        await fs.writeFile(join(local, name), name)
        return join(local, name)
      })
    )
    await app.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths })
    }, files)
    await page.getByTestId('sftp-tool-upload').click()
    const card = page.getByTestId('transfer-list')
    await expect(card).toContainText('Transfers: 2')
    await expect(page.getByTestId('sftp-entry-two.txt')).toBeVisible()
    expect(await fs.readFile(join(root, 'one.txt'), 'utf8')).toBe('one.txt')

    await expect(card.getByTestId('transfer-one.txt')).toHaveCount(0)
    await page.getByTestId('transfers-toggle').click()
    await expect(card.getByTestId('transfer-one.txt')).toContainText('Done')
    await card.getByRole('button', { name: 'Clear completed' }).click()
    await expect(card).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})
