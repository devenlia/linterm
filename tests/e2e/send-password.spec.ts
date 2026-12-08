import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { expect, expectTerminalFocus, launch, quitApp, SHOTS, tempUserData, terminalText, test } from './helpers'

const MASTER = 'correct horse battery'

async function waitForText(page: Page, text: string): Promise<void> {
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain(text)
}

test('Session actions: send the saved password to a sudo prompt in the terminal', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'login-pw' })
  const { app, page, errors } = await launch(tempUserData())
  try {
    // Connect and save the login password (needs a master password)
    await page.getByTestId('empty-new-session').click()
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-username').fill('tester')
    await page.getByTestId('session-name').fill('Sudo test')
    await page.getByTestId('session-save-connect').click()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('login-pw')
    await page.getByText('Save password').click()
    await page.getByTestId('prompt-submit').click()
    await page.getByTestId('master-new').fill(MASTER)
    await page.getByTestId('master-repeat').fill(MASTER)
    await page.getByTestId('master-setup-submit').click()
    await waitForText(page, 'Welcome to the test server')

    const button = page.getByTestId('send-password')
    await expect(page.getByTestId('session-actions')).toBeVisible()
    await expect(page.getByTestId('send-ctrl-alt-del')).toHaveCount(0)
    await expect(button).toHaveAttribute('data-prompt', 'false')

    // Without a password prompt nothing is sent
    await button.click()
    await expect(page.getByText('The terminal does not show a password prompt.')).toBeVisible()

    // sudo asks for the password: the button is highlighted and answers the prompt
    await expectTerminalFocus(page)
    await page.keyboard.type('sudo id')
    await page.keyboard.press('Enter')
    await waitForText(page, '[sudo] password for tester:')
    await expect(button).toHaveAttribute('data-prompt', 'true')
    await page.screenshot({ path: join(SHOTS, 'session-actions-password.png') })
    await button.click()
    await waitForText(page, 'sudo ok: id')
    await expect(button).toHaveAttribute('data-prompt', 'false')
    expect(await terminalText(page)).not.toContain('login-pw')
    await expectTerminalFocus(page)

    // The keyboard shortcut does the same
    await page.keyboard.type('sudo whoami')
    await page.keyboard.press('Enter')
    await expect(button).toHaveAttribute('data-prompt', 'true')
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+Shift+S')
    await waitForText(page, 'sudo ok: whoami')

    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})

test('Session actions: a rejected saved password is not sent again', async () => {
  const server = await startTestServer({
    root: mkdtempSync(join(tmpdir(), 'linterm-remote-')),
    password: 'login-pw',
    sudoPassword: 'other-sudo-pw'
  })
  const { app, page } = await launch(tempUserData())
  try {
    await page.getByTestId('empty-new-session').click()
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-username').fill('tester')
    await page.getByTestId('session-name').fill('Sudo test')
    await page.getByTestId('session-save-connect').click()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('login-pw')
    await page.getByText('Save password').click()
    await page.getByTestId('prompt-submit').click()
    await page.getByTestId('master-new').fill(MASTER)
    await page.getByTestId('master-repeat').fill(MASTER)
    await page.getByTestId('master-setup-submit').click()
    await waitForText(page, 'Welcome to the test server')

    const button = page.getByTestId('send-password')
    await expectTerminalFocus(page)
    await page.keyboard.type('sudo id')
    await page.keyboard.press('Enter')
    await expect(button).toHaveAttribute('data-prompt', 'true')
    await button.click()
    await waitForText(page, 'Sorry, try again.')
    await expect(button).toHaveAttribute('data-prompt', 'false')
    await button.click()
    await expect(page.getByText('The saved password was not accepted. Enter the password in the terminal.')).toBeVisible()

    // The user types the password: accepted
    await page.locator('textarea.xterm-helper-textarea').first().focus()
    await page.keyboard.type('other-sudo-pw')
    await page.keyboard.press('Enter')
    await waitForText(page, 'sudo ok: id')
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
