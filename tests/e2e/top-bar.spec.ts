import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { expect, launch, quitApp, SHOTS, tempUserData, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'
const settingsMod = process.platform === 'darwin' ? 'Meta' : 'Control'
const fullScreenKey = process.platform === 'darwin' ? 'Control+Meta+F' : 'F11'
const SETTINGS = { updateCheck: 'off', confirmCloseConnected: false }

interface Box {
  x: number
  y: number
  width: number
  height: number
}
const box = async (l: Locator): Promise<Box> => {
  const b = await l.boundingBox()
  if (!b) throw new Error('The element has no size')
  return b
}
const tab = (page: Page, title: string): Locator => page.locator(`[role="tab"][data-title="${title}"]`)

async function dragTab(page: Page, title: string, x: number, y: number): Promise<void> {
  const from = await box(tab(page, title))
  await page.mouse.move(from.x + 40, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + 50, from.y + from.height / 2 + 8, { steps: 3 })
  await page.mouse.move(x, y, { steps: 10 })
  await page.mouse.up()
}

test('Top bar: shows the tabs next to its buttons, the setting moves them to a separate row', async () => {
  const { app, page, errors } = await launch(tempUserData(SETTINGS))
  try {
    // Without a session, the top bar has its buttons for opening one
    await expect(page.getByTestId('quick-connect')).toBeVisible()
    await page.getByTestId('empty-local').click()
    await page.keyboard.press(`${mod}+L`)
    const bar = page.getByTestId('toolbar')
    await expect(bar.getByRole('tab')).toHaveCount(2)
    await expect(page.getByTestId('active-title')).toHaveCount(0)
    const top = await box(bar)
    expect((await box(page.locator('[data-group-body]'))).y).toBe(top.y + top.height)
    // The button for a new tab follows the last tab
    const last = await box(page.getByTestId('tab-1'))
    expect((await box(page.getByTestId('new-tab'))).x - (last.x + last.width)).toBeLessThan(30)

    await page.keyboard.press(`${settingsMod}+Comma`)
    await page.getByTestId('settings-nav-appearance').click()
    await page.getByRole('radio', { name: 'Separate row' }).click()
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(bar.getByRole('tab')).toHaveCount(0)
    await expect(page.getByTestId('group').getByRole('tab')).toHaveCount(2)
    await expect(page.getByTestId('active-title')).toContainText('Local (2)')
    await expect(page.getByTestId('quick-connect')).toBeVisible()

    // Back in the top bar; with the last tab, the top bar changes to its buttons for opening a session
    await page.keyboard.press(`${settingsMod}+Comma`)
    await page.getByTestId('settings-nav-appearance').click()
    await page.getByRole('radio', { name: 'Top bar' }).click()
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(bar.getByRole('tab')).toHaveCount(2)
    await page.getByTestId('tab-close-1').click()
    await expect(bar.getByRole('tab')).toHaveCount(1)
    await page.getByTestId('tab-close-0').click()
    await expect(page.getByTestId('empty-state')).toBeVisible()
    await expect(page.getByTestId('quick-connect')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Top bar: in a split view, the tabs are above their part and can be dragged between the parts', async () => {
  const { app, page, errors } = await launch(tempUserData(SETTINGS))
  try {
    await page.getByTestId('empty-local').click()
    await page.keyboard.press(`${mod}+D`)
    await expect(tab(page, 'Local (2)')).toBeVisible()
    const groups = page.getByTestId('group')
    const bar = page.getByTestId('toolbar')
    await expect(groups).toHaveCount(2)
    await expect(bar.getByRole('tab')).toHaveCount(2)
    await expect.poll(async () => (await box(groups.nth(1))).width).toBeGreaterThan(300)
    const right = await box(groups.nth(1))
    expect((await box(tab(page, 'Local'))).x).toBeLessThan(right.x)
    expect((await box(tab(page, 'Local (2)'))).x).toBeGreaterThanOrEqual(right.x)
    // The buttons are not covered by the tabs
    const more = page.getByTestId('toolbar-more')
    const buttons = await box((await more.isVisible()) ? more : page.getByTestId('toolbar-buttons'))
    const plus = await box(page.getByTestId('new-tab').last())
    expect(plus.x + plus.width).toBeLessThanOrEqual(buttons.x)

    // Without the sidebar, its button comes first and the tabs follow
    await page.keyboard.press(`${mod}+B`)
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
    const show = await box(page.getByRole('button', { name: 'Show sidebar' }))
    await expect.poll(async () => (await box(tab(page, 'Local'))).x).toBeGreaterThanOrEqual(show.x + show.width)
    await page.screenshot({ path: join(SHOTS, 'top-bar-no-sidebar.png') })
    await page.keyboard.press(`${mod}+B`)
    await expect(page.getByTestId('sidebar')).toBeVisible()

    // A part further down keeps its tabs
    await page.keyboard.press(`${mod}+E`)
    await expect(groups).toHaveCount(3)
    await expect(bar.getByRole('tab')).toHaveCount(2)
    await expect(groups.getByRole('tab')).toHaveAttribute('data-title', 'Local (3)')
    await page.screenshot({ path: join(SHOTS, 'top-bar-split.png') })

    // Dropped on the free area behind the tabs of the left part: at the end of them
    const left = await box(groups.nth(0))
    const y = (await box(bar)).y + 20
    await dragTab(page, 'Local (3)', left.x + left.width - 20, y)
    await expect(groups).toHaveCount(2)
    await dragTab(page, 'Local (2)', left.x + left.width - 20, y)
    await expect(groups).toHaveCount(1)
    await expect(bar.getByRole('tab')).toHaveCount(3)
    await expect(page.getByTestId('tab-2')).toHaveAttribute('data-title', 'Local (2)')
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Top bar: a single button shows the others while they leave too little space for the tabs', async () => {
  const { app, page, errors } = await launch(tempUserData(SETTINGS))
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(900, 600))
    await page.getByTestId('empty-local').click()
    await expect(page.getByTestId('split-right')).toBeVisible()
    await expect(page.getByTestId('toolbar-more')).toHaveCount(0)
    await page.keyboard.press(`${mod}+D`)
    await expect(page.getByTestId('group')).toHaveCount(2)
    await expect(page.getByTestId('split-right')).toBeHidden()
    const more = page.getByTestId('toolbar-more')
    await expect(tab(page, 'Local (2)')).toBeInViewport({ ratio: 1 })
    await more.click()
    await expect(page.getByTestId('split-right')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('split-right')).toBeHidden()
    await more.click()
    await page.screenshot({ path: join(SHOTS, 'top-bar-narrow.png') })
    await page.getByTestId('enter-fullscreen').click()
    await expect(page.getByTestId('fullscreen-bar')).toBeVisible()
    // Hidden with the top bar, the tabs are in their part
    await expect(page.getByTestId('group').getByRole('tab')).toHaveCount(2)
    await page.keyboard.press(fullScreenKey)
    await expect(page.getByTestId('toolbar').getByRole('tab')).toHaveCount(2)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Full screen: a button minimizes the window and keeps full screen', async () => {
  const { app, page, errors } = await launch(tempUserData(SETTINGS))
  try {
    await page.getByTestId('empty-local').click()
    await page.getByTestId('enter-fullscreen').click()
    if (process.platform === 'darwin') {
      // macOS does not minimize windows in full screen
      await expect(page.getByTestId('fullscreen-exit')).toBeVisible()
      await expect(page.getByTestId('fullscreen-minimize')).toHaveCount(0)
      return
    }
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      const state = globalThis as unknown as { minimized: number }
      state.minimized = 0
      // Not really minimized: the window would not draw any more
      win.minimize = () => void state.minimized++
    })
    await page.getByTestId('fullscreen-minimize').click()
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { minimized: number }).minimized)).toBe(1)
    await expect(page.getByTestId('fullscreen-bar')).toHaveAttribute('data-visible', 'false')
    await page.mouse.move(500, 300)
    await page.mouse.move(500, 0)
    await expect(page.getByTestId('fullscreen-bar')).toHaveAttribute('data-visible', 'true')
    await page.screenshot({ path: join(SHOTS, 'fullscreen-bar.png') })
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})
