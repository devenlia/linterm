import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, launch, quitApp, readJsonFile, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'

const hide = (page: Page) => page.getByRole('checkbox', { name: 'Do not show again' })

/** Opens local terminals and waits until each shell runs, so that LinTerm asks before closing them */
async function openTabs(page: Page, count: number): Promise<void> {
  await page.getByTestId('empty-local').click()
  for (let i = 0; i < count; i++) {
    if (i > 0) await page.keyboard.press(`${mod}+L`)
    await expect(page.getByRole('tab')).toHaveCount(i + 1)
    await expect.poll(async () => (await terminalText(page, i)).trim(), { timeout: 10_000 }).not.toBe('')
  }
}

const requestQuit = (page: Page): Promise<void> => page.evaluate(() => (globalThis as unknown as { close(): void }).close())

test('Closing tabs: the question can be turned off in the dialog, cancelling changes nothing', async () => {
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  try {
    await openTabs(page, 4)

    // Cancelled: the check mark has no effect, and the next question starts without it
    await page.keyboard.press(`${mod}+W`)
    await hide(page).check()
    await page.getByTestId('confirm-cancel').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press(`${mod}+W`)
    await expect(hide(page)).not.toBeChecked()

    // Confirmed without the check mark: LinTerm keeps asking, also for several tabs at once
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByRole('tab')).toHaveCount(3)
    await page.getByTestId('tab-0').click({ button: 'right' })
    await page.getByTestId('tab-close-right').click()
    await expect(page.getByRole('dialog')).toContainText('Close 2 tabs?')
    await hide(page).check()
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByRole('tab')).toHaveCount(1)
    await expect.poll(async () => (await readJsonFile<Record<string, unknown>>(join(ud, 'settings.json')))?.confirmCloseConnected).toBe(false)

    // The question before quitting is a setting of its own
    await requestQuit(page)
    await expect(page.getByRole('dialog')).toContainText('Quit LinTerm?')
    await page.getByTestId('confirm-cancel').click()

    await page.keyboard.press(`${mod}+W`)
    await expect(page.getByRole('tab')).toHaveCount(0)
    await expect(page.getByTestId('confirm-ok')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Quitting: the question can be turned off in the dialog and stays off after a restart', async () => {
  const ud = tempUserData()
  const first = await launch(ud)
  await openTabs(first.page, 1)
  const closed = first.app.waitForEvent('close')
  await requestQuit(first.page)
  await hide(first.page).check()
  // The window can be gone before the click is reported as done
  await first.page.getByTestId('confirm-ok').click().catch((err: unknown) => { if (!first.page.isClosed()) throw err })
  await closed
  const saved = await readJsonFile<Record<string, unknown>>(join(ud, 'settings.json'))
  expect(saved?.confirmQuit).toBe(false)
  expect(saved?.confirmCloseConnected ?? true).toBe(true)

  const second = await launch(ud)
  await openTabs(second.page, 1)
  const closedAgain = second.app.waitForEvent('close')
  await requestQuit(second.page)
  await closedAgain
  expect([...first.errors, ...second.errors]).toEqual([])
})

test('Closing tabs: no check mark when an administrator sets the question', async () => {
  const policy = { blocked: [], settings: { confirmCloseConnected: true } }
  const { app, page, errors } = await launch(tempUserData(), { LINTERM_TEST_POLICY: JSON.stringify(policy) })
  try {
    await openTabs(page, 1)
    await page.keyboard.press(`${mod}+W`)
    await expect(page.getByTestId('confirm-ok')).toBeVisible()
    await expect(hide(page)).toHaveCount(0)
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByRole('tab')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})
