import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { keyringName } from '../../src/shared/keyring'
import { startTestServer, type TestServer } from '../support/testServer'
import { expect, launch, readJsonFile, SHOTS, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'
const MASTER = 'correct horse battery'

let server: TestServer
let userData: string

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'pw' })
  userData = tempUserData()
})

test.afterAll(async () => {
  await server?.close()
})

async function waitForText(page: Page, text: string): Promise<void> {
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain(text)
}

async function quit(app: ElectronApplication, page: Page): Promise<void> {
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
}

async function connectViaPalette(page: Page): Promise<void> {
  await expect(page.getByTestId('tree-item-Vault test')).toBeVisible()
  await page.keyboard.press(`${mod}+P`)
  await page.getByTestId('palette-input').fill('Vault')
  await page.keyboard.press('Enter')
}

async function openPasswordSettings(page: Page): Promise<void> {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-security').click()
  await expect(page.getByTestId('vault-state')).toBeVisible()
}

test('Saving a password requires a master password', async () => {
  const { app, page, errors } = await launch(userData)
  await page.getByTestId('empty-new-session').click()
  await page.getByTestId('session-host').fill('127.0.0.1')
  await page.getByTestId('session-port').fill(String(server.port))
  await page.getByTestId('session-username').fill('tester')
  await page.getByTestId('session-name').fill('Vault test')
  await page.getByTestId('session-save-connect').click()
  await page.getByTestId('hostkey-accept').click()

  await page.getByTestId('prompt-password').fill('pw')
  await page.getByText('Save password').click()
  await page.getByTestId('prompt-submit').click()

  // The password is saved after the login succeeded: first a master password is needed
  await expect(page.getByRole('heading', { name: 'Set master password' })).toBeVisible()
  await page.getByTestId('master-new').fill('short')
  await page.getByTestId('master-setup-submit').click()
  await expect(page.getByText('The master password must be at least 8 characters long.')).toBeVisible()
  await page.getByTestId('master-new').fill(MASTER)
  await page.getByTestId('master-repeat').fill(MASTER)
  await page.screenshot({ path: join(SHOTS, 'master-password-setup.png') })
  await page.getByTestId('master-setup-submit').click()
  await expect(page.getByTestId('master-new')).toHaveCount(0)
  await waitForText(page, 'Welcome to the test server')

  await expect.poll(async () => (await readJsonFile<{ version: number }>(join(userData, 'secrets.json')))?.version).toBe(2)
  const file = JSON.parse(await fs.readFile(join(userData, 'secrets.json'), 'utf8'))
  expect(file.vault.kdf.name).toBe('scrypt')
  expect(Object.keys(file.entries)).toHaveLength(1)

  await openPasswordSettings(page)
  await expect(page.getByTestId('vault-state')).toHaveAttribute('data-state', 'unlocked')
  await page.getByTestId('vault-details-toggle').click()
  await expect(page.getByTestId('vault-details')).toContainText('scrypt')
  // The e2e tests start with --password-store=basic, so Linux has no keyring; macOS and Windows use theirs
  if (process.platform === 'linux') await expect(page.getByTestId('vault-details')).toContainText('Only the master password protects the data key.')
  else await expect(page.getByTestId('vault-details')).toContainText(`additionally encrypted with the keyring of the operating system (${keyringName(process.platform)})`)
  await page.getByTestId('vault-details').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(SHOTS, 'master-password-details.png') })
  await page.getByTestId('vault-lock').click()
  await expect(page.getByTestId('vault-state')).toHaveAttribute('data-state', 'locked')
  await page.getByTestId('vault-state').scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(SHOTS, 'master-password-settings.png') })
  await page.getByRole('button', { name: 'Done' }).click()

  expect(errors).toEqual([])
  await quit(app, page)
})

test('After a restart the master password is requested at the start and unlocks the saved password once', async () => {
  const { app, page, errors } = await launch(userData)

  await expect(page.getByRole('heading', { name: 'Unlock saved passwords' })).toBeVisible()
  await page.getByTestId('master-password').fill('incorrect password')
  await page.getByTestId('master-unlock').click()
  await expect(page.getByText('Incorrect master password. Please try again.')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, 'master-password-unlock.png') })
  await page.getByTestId('master-password').fill(MASTER)
  await page.getByTestId('master-unlock').click()
  await expect(page.getByTestId('master-password')).toHaveCount(0)
  await connectViaPalette(page)
  await waitForText(page, 'Welcome to the test server')
  await expect(page.getByTestId('prompt-password')).toHaveCount(0)

  // Second connection: no further prompt
  await page.keyboard.press(`${mod}+P`)
  await page.getByTestId('palette-input').fill('Vault')
  await page.keyboard.press('Enter')
  await expect.poll(() => server.connections(), { timeout: 10_000 }).toBe(2)
  await expect(page.getByTestId('master-password')).toHaveCount(0)
  await expect(page.getByTestId('prompt-password')).toHaveCount(0)

  // Change the master password in the settings
  await openPasswordSettings(page)
  await page.getByTestId('vault-change').click()
  await page.getByTestId('master-current').fill('incorrect password')
  await page.getByTestId('master-new').fill('new master password')
  await page.getByTestId('master-repeat').fill('new master password')
  await page.getByTestId('master-change-submit').click()
  await expect(page.getByText('Incorrect master password.')).toBeVisible()
  await page.getByTestId('master-current').fill(MASTER)
  await page.getByTestId('master-change-submit').click()
  await expect(page.getByTestId('master-current')).toHaveCount(0)
  await page.getByRole('button', { name: 'Done' }).click()

  expect(errors).toEqual([])
  await quit(app, page)
})

test('The request at the start can be postponed and turned off', async () => {
  const first = await launch(userData)
  await expect(first.page.getByTestId('master-unlock-cancel')).toHaveText('Later')
  await first.page.getByTestId('master-unlock-cancel').click()
  await expect(first.page.getByTestId('master-password')).toHaveCount(0)
  // Requested again when the saved password is needed
  await connectViaPalette(first.page)
  await expect(first.page.getByTestId('master-unlock-cancel')).toHaveText('Cancel')
  await first.page.getByTestId('master-password').fill('new master password')
  await first.page.getByTestId('master-unlock').click()
  await waitForText(first.page, 'Welcome to the test server')

  await openPasswordSettings(first.page)
  await first.page.getByRole('switch', { name: 'Request master password at startup' }).click()
  await first.page.getByTestId('vault-autolock').scrollIntoViewIfNeeded()
  await first.page.screenshot({ path: join(SHOTS, 'master-password-at-start-setting.png') })
  await first.page.getByRole('button', { name: 'Done' }).click()
  await expect
    .poll(async () => (await readJsonFile<{ masterPasswordAtStart: boolean }>(join(userData, 'settings.json')))?.masterPasswordAtStart)
    .toBe(false)
  expect(first.errors).toEqual([])
  await quit(first.app, first.page)

  const second = await launch(userData)
  await expect(second.page.getByTestId('tree-item-Vault test')).toBeVisible()
  // The request would follow right after the session list appears; give it time to show up
  await second.page.waitForTimeout(500)
  await expect(second.page.getByTestId('master-password')).toHaveCount(0)
  expect(second.errors).toEqual([])
  await quit(second.app, second.page)
})

test('A forgotten master password deletes the saved passwords', async () => {
  const { app, page, errors } = await launch(userData)
  await connectViaPalette(page)

  await page.getByTestId('master-forgot').click()
  await page.getByTestId('master-reset-confirm').click()
  // The saved password is gone: LinTerm asks for it again
  await expect(page.getByTestId('prompt-password')).toBeVisible()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await waitForText(page, 'Welcome to the test server')

  const file = JSON.parse(await fs.readFile(join(userData, 'secrets.json'), 'utf8'))
  expect(file).toEqual({ version: 2, entries: {} })
  await openPasswordSettings(page)
  await expect(page.getByTestId('vault-state')).toHaveAttribute('data-state', 'off')
  await page.getByRole('button', { name: 'Done' }).click()

  expect(errors).toEqual([])
  await quit(app, page)
})
