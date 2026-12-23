import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, quitApp, readJsonFile, SHOTS, tempUserData } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('settings: pages in the sidebar, search across all pages, collapsed advanced settings', async () => {
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
  await page.keyboard.press(`${mod}+Comma`)
  const dialog = page.getByRole('dialog')
  const content = page.getByTestId('settings-page')

  // Pages in the sidebar
  await expect(page.getByTestId('settings-nav-general')).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('settings-nav-terminal').click()
  await expect(page.getByTestId('settings-nav-terminal')).toHaveAttribute('aria-current', 'page')
  await expect(content).toHaveAttribute('data-page', 'terminal')
  await expect(page.getByTestId('font-size')).toBeVisible()

  // Labels of segmented controls stay on one line and are not cut off
  const contextMenu = content.getByRole('radio', { name: 'Context menu' })
  await expect(contextMenu).toBeVisible()
  expect(await contextMenu.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)

  // Rarely changed settings are collapsed and the dialog remembers when they are opened
  await expect(page.getByTestId('line-height')).toHaveCount(0)
  await page.getByTestId('settings-advanced-font').click()
  await expect(page.getByTestId('line-height')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '30-settings-terminal.png') })

  // Search finds settings on several pages and shows where they are
  const search = page.getByTestId('settings-search')
  await page.keyboard.press(`${mod}+F`)
  await expect(search).toBeFocused()
  await search.fill('pass')
  await expect(content).toHaveAttribute('data-page', 'search')
  await expect(page.getByTestId('settings-section-passwords')).toContainText('Security › Saved passwords')
  await expect(page.getByTestId('settings-section-rdpToken')).toContainText('RDP › Two-factor authentication')
  await expect(page.getByTestId('settings-section-confirmations')).toHaveCount(0)
  await expect(page.getByRole('switch', { name: /Try default keys/ })).toBeVisible()
  await expect(page.getByRole('switch', { name: /Blinking cursor/ })).toHaveCount(0)
  await page.screenshot({ path: join(SHOTS, '31-settings-search.png') })

  // A match in the advanced part is shown without opening it, and a setting changed there is saved
  await search.fill('letter spacing')
  await expect(page.getByTestId('letter-spacing')).toBeVisible()
  await expect(page.getByTestId('line-height')).toHaveCount(0)
  await page.getByTestId('letter-spacing').getByRole('button', { name: 'Larger' }).click()
  await expect.poll(async () => JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8')).letterSpacing).toBe(1)

  await search.fill('no such setting')
  await expect(page.getByTestId('settings-no-results')).toBeVisible()

  // Escape clears the search first, then closes the dialog
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(dialog).toBeVisible()
  await expect(content).toHaveAttribute('data-page', 'terminal')

  // Selecting a page ends the search
  await search.fill('sudo')
  await page.getByTestId('settings-nav-files').click()
  await expect(search).toHaveValue('')
  await expect(content).toHaveAttribute('data-page', 'files')
  await expect(page.getByRole('switch', { name: /Warn before sudo mode/ })).toBeVisible()

  await search.press('Escape')
  await expect(dialog).toHaveCount(0)

  // The search also covers the German texts
  await page.keyboard.press(`${mod}+Comma`)
  await page.getByTestId('settings-nav-general').click()
  await page.getByTestId('language').selectOption('de')
  await search.fill('zeilenhöhe')
  await expect(page.getByTestId('line-height')).toBeVisible()
  await expect(page.getByTestId('settings-section-font')).toContainText('Terminal › Schrift und Farben')
  await search.fill('')
  await page.getByTestId('language').selectOption('en')
  await page.getByRole('button', { name: 'Done' }).click()

  expect(errors).toEqual([])
  await app.close()
})

test('settings: a change made right before closing the window is saved', async () => {
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
  await page.keyboard.press(`${mod}+Comma`)
  await page.getByTestId('settings-nav-terminal').click()
  await page.getByTestId('settings-advanced-font').click()
  await page.getByTestId('letter-spacing').getByRole('button', { name: 'Larger' }).click()
  expect(errors).toEqual([])
  // Closed at once, before the short delay after which settings are saved
  await quitApp(app, page)
  expect((await readJsonFile<{ letterSpacing?: number }>(join(ud, 'settings.json')))?.letterSpacing).toBe(1)
})
