import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, quitApp, readJsonFile, tempUserData } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('restrictions of an administrator: refused by the main process, shown in the settings, own values kept', async () => {
  const ud = tempUserData({ updateCheck: 'off', masterPasswordAutoLock: 0 })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [{ id: 's1', kind: 'session', name: 'Server', config: { host: '127.0.0.1', port: 1, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  const policy = { blocked: ['actions', 'savedPasswords'], settings: { sessionLog: true }, maxAutoLockMinutes: 15 }
  const { app, page, errors } = await launch(ud, { LINTERM_TEST_POLICY: JSON.stringify(policy) })
  try {
    await expect(page.getByTestId('tree-item-Server')).toBeVisible()

    // The main process refuses, no matter what the user interface sends
    const refused = await page.evaluate(async () => {
      return JSON.stringify(
        await (globalThis as unknown as { linterm: { actions: { prepareSecrets(id: string, values: Record<string, string>, save: string[]): Promise<unknown> } } }).linterm.actions.prepareSecrets('a1', {}, [])
      )
    })
    expect(refused).toContain('turned off by your administrator')

    // The menu of a session no longer offers actions
    await page.getByTestId('tree-item-Server').click({ button: 'right' })
    await expect(page.getByTestId('action-submenu')).toHaveAttribute('data-disabled', '')
    await page.keyboard.press('Escape')

    // A setting of the policy is shown but cannot be changed
    await page.keyboard.press(`${mod}+Comma`)
    await page.getByTestId('settings-nav-logging').click()
    const log = page.getByRole('switch', { name: /Log all sessions/ })
    await expect(log).toBeChecked()
    await expect(log).toBeDisabled()
    await expect(page.getByText('Set by your administrator.').first()).toBeVisible()

    // Another setting is saved without writing the values of the policy into the settings of the user
    await page.getByRole('switch', { name: /Time stamp/ }).click()
    await expect.poll(async () => (await readJsonFile<Record<string, unknown>>(join(ud, 'settings.json')))?.sessionLogTimestamps).toBe(true)
    const saved = await readJsonFile<Record<string, unknown>>(join(ud, 'settings.json'))
    expect(saved?.sessionLog ?? false).toBe(false)
    expect(saved?.masterPasswordAutoLock ?? 0).toBe(0)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})
