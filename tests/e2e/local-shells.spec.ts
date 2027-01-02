import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, launch, SHOTS, tempUserData, terminalText, test } from './helpers'

// Shell detection on Windows (PowerShell, CMD, WSL) cannot be simulated here; the parsing is covered by unit tests.
test.skip(process.platform === 'win32', 'uses /bin/sh and /bin/bash')

/** A shells list like /etc/shells, so the test does not depend on the shells of the machine. */
function shellsEnv(): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'linterm-shells-'))
  const file = join(dir, 'shells')
  writeFileSync(file, '# test\n/bin/sh\n/bin/bash\n/usr/sbin/nologin\n')
  return { LINTERM_SHELLS_FILE: file, SHELL: '/bin/bash' }
}

/** Type a command once the terminal has the focus (it returns a moment after menus and dialogs close). */
async function run(page: Awaited<ReturnType<typeof launch>>['page'], pane: number, command: string): Promise<void> {
  await expect(page.locator('[data-testid^="pane-"]').nth(pane).locator('textarea.xterm-helper-textarea')).toBeFocused()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}

const closeApp = async (app: Awaited<ReturnType<typeof launch>>['app'], page: Awaited<ReturnType<typeof launch>>['page']): Promise<void> => {
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
}

test('local terminal: default shell from the settings and another shell from the new tab menu', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', tabPosition: 'below' }), shellsEnv())

  // Select the default shell in the settings (once the app is ready, or the shortcut gets lost)
  await expect(page.getByTestId('empty-local')).toBeVisible()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-terminal').click()
  const select = page.getByTestId('local-shell')
  await expect(select.locator('option')).toHaveText(['System default', 'sh', 'bash'])
  await select.selectOption({ label: 'sh' })
  await page.screenshot({ path: join(SHOTS, '16-local-shell-setting.png') })
  await page.getByRole('button', { name: 'Done' }).click()

  // New local terminals use it
  await page.getByTestId('empty-local').click()
  await expect(page.getByTestId('active-title')).toContainText('sh')
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toMatch(/\S/)
  await run(page, 0, 'echo ID-$0')
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('ID-/bin/sh')

  // Another shell from the new tab menu, without changing the default
  await page.getByTestId('new-tab').click()
  await page.getByTestId('local-shell-submenu').focus()
  await page.getByTestId('local-shell-submenu').press('ArrowRight')
  await expect(page.getByTestId('local-shell-nologin')).toHaveCount(0)
  await page.getByTestId('local-shell-bash').click()
  await expect(page.getByTestId('active-title')).toContainText('bash')
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toMatch(/\S/)
  await run(page, 1, 'echo ID-$0')
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toContain('ID-/bin/bash')

  // Splitting a local terminal keeps its shell
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+D' : 'Control+Shift+D')
  await expect(page.getByTestId('active-title')).toContainText('bash')
  await expect.poll(() => terminalText(page, 2), { timeout: 10_000 }).toMatch(/\S/)
  await run(page, 2, 'echo ID-$0')
  await expect.poll(() => terminalText(page, 2), { timeout: 10_000 }).toContain('ID-/bin/bash')

  // Right click on the local terminal in the sidebar: another shell, no switch to an existing terminal
  await page.getByTestId('sidebar-local').click({ button: 'right' })
  await expect(page.getByTestId('sidebar-local-context')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '17-local-context-menu.png') })
  await page.getByTestId('local-menu-shell-sh').click()
  await expect(page.getByTestId('sidebar-local-count')).toHaveText('4')
  await expect(page.getByTestId('active-title')).toContainText('sh (2)')
  await expect.poll(() => terminalText(page, 3), { timeout: 10_000 }).toMatch(/\S/)
  await run(page, 3, 'echo ID-$0')
  await expect.poll(() => terminalText(page, 3), { timeout: 10_000 }).toContain('ID-/bin/sh')

  // The "…" button offers the same menu, including the default shell setting
  await page.getByTestId('sidebar-local-menu').click()
  await expect(page.getByTestId('local-menu-shell-bash')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '18-local-more-menu.png') })
  await page.getByTestId('local-menu-settings').click()
  await expect(page.getByTestId('local-shell')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByTestId('sidebar-local-count')).toHaveText('4')

  expect(errors).toEqual([])
  await closeApp(app, page)
})

test('local terminal: a shell that is not installed is not started', async () => {
  // A long path must leave room for the hint next to the field
  const missing = join(tmpdir(), 'linterm-no-such-dir', 'a-long-folder-name-'.repeat(4), 'fish')
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', localShell: missing }), shellsEnv())

  await page.getByTestId('empty-local').click()
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('is not available on this computer')

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-terminal').click()
  await expect(page.getByTestId('local-shell')).toHaveValue(missing)
  await expect(page.getByText('The selected shell is not available on this computer.')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  expect(errors).toEqual([])
  await closeApp(app, page)
})
