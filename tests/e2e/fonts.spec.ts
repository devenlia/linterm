import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, SHOTS, tempUserData } from './helpers'

const openTerminalSettings = async (page: Awaited<ReturnType<typeof launch>>['page']): Promise<void> => {
  await expect(page.getByTestId('empty-local')).toBeVisible()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByRole('radio', { name: 'Terminal' }).click()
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
