import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, launch, tempUserData, test } from './helpers'

test('the start of the app does not contact any server', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'linterm-net-')), 'net.json')
  const { app, page } = await launch(tempUserData(), {}, [`--log-net-log=${log}`])
  await expect(page.getByTestId('empty-state')).toBeVisible()
  // Chromium requests the spelling dictionary right after the start
  await page.waitForTimeout(1000)
  await app.close()
  const text = readFileSync(log, 'utf8')
  // The log was written
  expect(text).toContain('"constants"')
  expect([...new Set(text.match(/https?:\/\/[^"\\ ]+/g) ?? [])]).toEqual([])
})
