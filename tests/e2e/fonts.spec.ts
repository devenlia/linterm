import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, SHOTS, tempUserData } from './helpers'

const openTerminalSettings = async (page: Awaited<ReturnType<typeof launch>>['page']): Promise<void> => {
  await expect(page.getByTestId('empty-local')).toBeVisible()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-terminal').click()
}

test('terminal font: select an installed font or enter another font name', async () => {
  const { app, page, errors } = await launch(tempUserData())
  await openTerminalSettings(page)

  const select = page.getByTestId('font-family')
  await expect(select).toBeEnabled()
  await expect(select).toHaveValue('JetBrains Mono')
  await expect(page.getByTestId('font-family-custom')).toHaveCount(0)

  // Installed monospace fonts are listed in their own group
  const mono = select.locator('optgroup[label="Monospace fonts"] option')
  await expect.poll(() => mono.count()).toBeGreaterThan(0)
  const family = (await mono.first().textContent()) ?? ''
  await select.selectOption({ label: family })
  await expect(page.getByTestId('font-preview')).toHaveAttribute('style', new RegExp(`font-family: "${family}"`))
  await page.screenshot({ path: join(SHOTS, '17-font-select.png') })

  // A font name that is not installed is kept and explained
  await select.selectOption({ label: 'Custom font' })
  const custom = page.getByTestId('font-family-custom')
  await custom.fill('Example Mono')
  await custom.press('Enter')
  await expect(page.getByText('This font is not installed on this computer. The terminal uses JetBrains Mono instead.')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '18-font-custom.png') })

  expect(errors).toEqual([])
  await app.close()
})

test('terminal font: a saved font name that is not installed still loads', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', fontFamily: 'Example Mono' }))
  await openTerminalSettings(page)
  await expect(page.getByTestId('font-family')).toHaveValue('\u0000custom')
  await expect(page.getByTestId('font-family-custom')).toHaveValue('Example Mono')
  await expect(page.getByTestId('font-preview')).toHaveAttribute('style', /font-family: "Example Mono", "JetBrains Mono"/)
  expect(errors).toEqual([])
  await app.close()
})

test('terminal appearance: zoom with keys and mouse wheel, line height, contrast and interface size', async () => {
  const { app, page, errors } = await launch(tempUserData())
  const innerWidth = (): Promise<number> => page.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth)
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const fontSize = page.getByTestId('font-size').locator('span')

  // Zoom in a local terminal
  await page.getByTestId('empty-local').click()
  const input = page.locator('textarea.xterm-helper-textarea').first()
  await expect(input).toBeFocused()
  await page.keyboard.press(`${mod}+Equal`)
  await page.keyboard.press(`${mod}+Equal`)
  const host = page.locator('.terminal-host').first()
  const box = await host.boundingBox()
  await page.mouse.move((box?.x ?? 0) + 50, (box?.y ?? 0) + 50)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 120)
  await page.keyboard.up('Control')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-terminal').click()
  await expect(fontSize).toHaveText('15 pt')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(input).toBeFocused()
  await page.keyboard.press(`${mod}+Digit0`)

  // Line height, letter spacing, colors and contrast
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-terminal').click()
  await expect(fontSize).toHaveText('14 pt')
  // Line height, letter spacing and minimum contrast are in the collapsed "Advanced" part
  const advanced = page.getByTestId('settings-advanced-font')
  if ((await advanced.getAttribute('aria-expanded')) === 'false') await advanced.click()
  await page.getByTestId('line-height').selectOption('1.3')
  await page.getByTestId('letter-spacing').getByRole('button', { name: 'Larger' }).click()
  await expect(page.getByTestId('letter-spacing')).toContainText('1 px')
  await page.getByTestId('terminal-theme').selectOption({ label: 'High contrast (dark)' })
  await page.getByTestId('minimum-contrast').selectOption({ label: '4.5:1' })
  await page.screenshot({ path: join(SHOTS, '19-terminal-appearance.png') })

  // Interface size
  await page.getByTestId('settings-nav-appearance').click()
  const width = await innerWidth()
  await page.getByTestId('ui-scale').selectOption('125')
  await expect.poll(() => innerWidth()).toBeLessThan(width * 0.9)
  await page.screenshot({ path: join(SHOTS, '20-interface-size.png') })
  await page.getByTestId('ui-scale').selectOption('100')
  await expect.poll(() => innerWidth()).toBe(width)
  await page.getByRole('button', { name: 'Done' }).click()
  await page.screenshot({ path: join(SHOTS, '21-terminal-contrast.png') })

  expect(errors).toEqual([])
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
})
