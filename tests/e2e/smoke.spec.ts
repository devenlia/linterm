import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, SHOTS, tempUserData } from './helpers'

test('startet ohne Fehler und zeigt den Willkommensbildschirm', async () => {
  const { app, page, errors } = await launch(tempUserData())
  await expect(page.getByTestId('empty-state')).toBeVisible()
  await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '01-empty.png') })
  expect(errors).toEqual([])
  await app.close()
})

test('switches the language at runtime (English ↔ German)', async () => {
  const { app, page, errors } = await launch(tempUserData())
  await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('language').selectOption('de')
  // Settings dialog stays open and is translated, the rest of the UI too
  await expect(page.getByRole('button', { name: 'Fertig' })).toBeVisible()
  await expect(page.getByText('Willkommen bei LinTerm')).toBeVisible()
  await page.getByTestId('language').selectOption('en')
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible()
  await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
  expect(errors).toEqual([])
  await app.close()
})

test('dialogs open centred, without moving into place', async () => {
  const { app, page, errors } = await launch(tempUserData())
  await expect(page.getByText('Welcome to LinTerm')).toBeVisible()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  // Rewind the opening animation to its first frame and measure there
  const offset = await dialog.evaluate((el) => {
    for (const a of el.getAnimations()) {
      a.pause()
      a.currentTime = 0
    }
    const r = el.getBoundingClientRect()
    return {
      x: Math.abs(r.left + r.width / 2 - el.ownerDocument.documentElement.clientWidth / 2),
      y: Math.abs(r.top + r.height / 2 - el.ownerDocument.documentElement.clientHeight / 2)
    }
  })
  expect(offset.x).toBeLessThan(4)
  expect(offset.y).toBeLessThan(12)
  expect(errors).toEqual([])
  await app.close()
})
