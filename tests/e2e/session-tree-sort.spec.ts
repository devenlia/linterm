import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, launch, readJsonFile, SHOTS, tempUserData, test } from './helpers'

const ssh = (host: string): Record<string, unknown> => ({ host, port: 22, username: 'demo', auth: 'password' })

/** Names of the rows as shown, from top to bottom */
const rowNames = (page: Page): Promise<string[]> =>
  page
    .locator('[data-testid="session-tree"] [data-testid^="tree-item-"]')
    .evaluateAll((rows) => rows.map((r) => (r.getAttribute('data-testid') ?? '').replace('tree-item-', '')))

test('session list: sorted by name with sessions first, other orders in the settings, saved order kept', async () => {
  const ud = tempUserData()
  const savedOrder = ['Servers', 'web-10', 'Archive', 'web-2', 'bastion']
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        { id: 'f1', kind: 'folder', name: 'Servers', children: [] },
        { id: 's1', kind: 'session', name: 'web-10', config: ssh('192.0.2.10') },
        { id: 'f2', kind: 'folder', name: 'Archive', children: [] },
        { id: 's2', kind: 'session', name: 'web-2', config: ssh('192.0.2.2') },
        { id: 's3', kind: 'session', name: 'bastion', config: ssh('192.0.2.1') }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('tree-item-bastion')).toBeVisible()
    await expect.poll(() => rowNames(page)).toEqual(['bastion', 'web-2', 'web-10', 'Archive', 'Servers'])
    await page.screenshot({ path: join(SHOTS, '40-session-tree-sorted.png') })

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-appearance').click()
    const select = page.getByTestId('session-tree-sort')
    await expect(select).toHaveValue('name-sessions-first')

    await select.selectOption('name-folders-first')
    await expect.poll(() => rowNames(page)).toEqual(['Archive', 'Servers', 'bastion', 'web-2', 'web-10'])

    await select.selectOption('manual')
    await expect.poll(() => rowNames(page)).toEqual(savedOrder)
    await expect
      .poll(async () => (await readJsonFile<{ sessionTreeSort?: string }>(join(ud, 'settings.json')))?.sessionTreeSort)
      .toBe('manual')

    // Sorting only changes the display: the saved order is unchanged
    const saved = await readJsonFile<{ tree: { name: string }[] }>(join(ud, 'sessions.json'))
    expect(saved?.tree.map((n) => n.name)).toEqual(savedOrder)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
