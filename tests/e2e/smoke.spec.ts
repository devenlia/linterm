import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, SHOTS, tempUserData } from './helpers'

test('startet ohne Fehler und zeigt den Willkommensbildschirm', async () => {
  const { app, page, errors } = await launch(tempUserData())
  await expect(page.getByTestId('empty-state')).toBeVisible()
  await expect(page.getByText('Willkommen bei LinTerm')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '01-empty.png') })
  expect(errors).toEqual([])
  await app.close()
})
