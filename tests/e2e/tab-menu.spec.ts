import type { Page } from '@playwright/test'
import { expect, launch, quitApp, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'

const titles = (page: Page): Promise<(string | null)[]> =>
  page.locator('[data-testid="tab-strip"] [role="tab"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-title')))

async function choose(page: Page, title: string, item: string): Promise<void> {
  await page.locator(`[role="tab"][data-title="${title}"]`).click({ button: 'right' })
  await page.getByTestId(item).click()
  await expect(page.getByTestId('tab-context-menu')).toHaveCount(0)
}

/** Opens local terminals and waits until each shell runs, so that all tabs count as running */
async function openTabs(page: Page, count: number): Promise<void> {
  await page.getByTestId('empty-local').click()
  for (let i = 0; i < count; i++) {
    if (i > 0) await page.keyboard.press(`${mod}+L`)
    await expect(page.getByRole('tab')).toHaveCount(i + 1)
    await expect.poll(async () => (await terminalText(page, i)).trim(), { timeout: 10_000 }).not.toBe('')
  }
}

test('Tab menu: pinned tabs come first and stay open when other tabs are closed', async () => {
  const { app, page, errors } = await launch(tempUserData())
  try {
    await openTabs(page, 5)
    expect(await titles(page)).toEqual(['Local', 'Local (2)', 'Local (3)', 'Local (4)', 'Local (5)'])

    await choose(page, 'Local (4)', 'tab-pin')
    expect(await titles(page)).toEqual(['Local (4)', 'Local', 'Local (2)', 'Local (3)', 'Local (5)'])
    await expect(page.getByTestId('pinned-separator')).toHaveCount(1)
    await expect(page.getByTestId('tab-0')).toHaveAttribute('data-pinned', 'true')

    // A middle click does not close a pinned tab
    await page.getByTestId('tab-0').click({ button: 'middle' })
    await expect(page.getByTestId('confirm-ok')).toHaveCount(0)
    await expect(page.getByRole('tab')).toHaveCount(5)

    // Dragging a pinned tab behind the others keeps it in front
    const from = (await page.getByTestId('tab-0').boundingBox())!
    const to = (await page.getByTestId('tab-4').boundingBox())!
    await page.mouse.move(from.x + 20, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width - 5, to.y + 10, { steps: 10 })
    await page.mouse.up()
    expect((await titles(page))[0]).toBe('Local (4)')

    // Left: one question for both tabs; cancelling keeps them
    await choose(page, 'Local (3)', 'tab-close-left')
    await expect(page.getByRole('dialog')).toContainText('Close 2 tabs?')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('tab')).toHaveCount(5)
    await choose(page, 'Local (3)', 'tab-close-left')
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => titles(page)).toEqual(['Local (4)', 'Local (3)', 'Local (5)'])

    // Right: a single tab is asked about by name; nothing is left on that side afterwards
    await choose(page, 'Local (3)', 'tab-close-right')
    await expect(page.getByRole('dialog')).toContainText('Close “Local (5)”?')
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => titles(page)).toEqual(['Local (4)', 'Local (3)'])
    await page.locator('[role="tab"][data-title="Local (3)"]').click({ button: 'right' })
    for (const id of ['tab-close-others', 'tab-close-left', 'tab-close-right']) await expect(page.getByTestId(id)).toHaveAttribute('data-disabled', '')
    await page.keyboard.press('Escape')

    // The pin in the tab unpins it
    await page.getByTestId('tab-unpin-0').click()
    await expect(page.getByTestId('pinned-separator')).toHaveCount(0)
    await expect(page.getByTestId('tab-close-0')).toHaveCount(1)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Tab menu: closing the others shows the remaining tab and leaves other groups alone', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', confirmCloseConnected: false, tabPosition: 'below' }))
  try {
    await openTabs(page, 3)
    await page.keyboard.press(`${mod}+D`)
    await expect(page.getByTestId('group')).toHaveCount(2)
    await choose(page, 'Local', 'tab-close-others')
    await expect(page.getByTestId('group')).toHaveCount(2)
    const first = page.getByTestId('group').first()
    await expect(first.getByRole('tab')).toHaveCount(1)
    await expect(first.getByRole('tab')).toHaveAttribute('aria-selected', 'true')
    await expect(first.getByRole('tab')).toHaveAttribute('data-title', 'Local')
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Tab menu: works with the compact tab style', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', confirmCloseConnected: false, tabStyle: 'menu' }))
  try {
    await page.getByTestId('empty-local').click()
    await page.keyboard.press(`${mod}+L`)
    await expect(page.getByTestId('tab-menu')).toContainText('2/2')
    await page.getByTestId('tab-menu').click({ button: 'right' })
    await page.getByTestId('tab-pin').click()
    await expect(page.getByTestId('tab-menu')).toContainText('1/2')
    await page.getByTestId('tab-menu').click({ button: 'right' })
    await page.getByTestId('tab-close-others').click()
    await expect(page.getByTestId('tab-menu')).not.toContainText('/')
    // The list still opens with a left click
    await page.getByTestId('tab-menu').click()
    await expect(page.getByTestId('menu-tab-0')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})
