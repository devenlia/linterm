import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, readJsonFile, SHOTS, tempUserData } from './helpers'

test('session editor: options are collapsed with a summary and open when a session sets its own values', async () => {
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  await page.getByTestId('empty-new-session').click()
  await page.getByTestId('session-host').fill('192.0.2.10')

  // Collapsed groups show what applies
  const terminal = page.getByTestId('session-options-terminal')
  await expect(terminal).toContainText('Default')
  await expect(page.getByTestId('session-options-log')).toContainText('As in the settings: do not log')
  await expect(page.getByTestId('session-options-notes')).toContainText('None')
  await expect(page.getByTestId('session-start-command')).toHaveCount(0)
  await page.screenshot({ path: join(SHOTS, '32-session-editor.png') })

  // An invalid keepalive opens its group and shows the error
  await page.getByTestId('session-options-terminal-toggle').click()
  await page.getByTestId('session-start-command').fill('tmux attach || tmux')
  await page.getByTestId('session-keepalive').fill('5000')
  await page.getByTestId('session-options-terminal-toggle').click()
  await expect(terminal).toContainText('Customized')
  await expect(terminal).toContainText('Start command, Keepalive')
  await page.getByTestId('session-save').click()
  await expect(page.getByTestId('session-keepalive')).toBeVisible()
  await expect(terminal).toContainText('Enter a value from 0 to 3600.')
  await page.getByTestId('session-keepalive').fill('60')

  // Overriding the settings shows what the settings say and leads back to them
  await page.getByTestId('session-options-log-toggle').click()
  await page.getByTestId('session-log-mode').selectOption('on')
  await expect(page.getByTestId('inherit-hint')).toContainText('Settings: Do not log')
  await page.getByTestId('inherit-hint').getByRole('button', { name: 'Use settings' }).click()
  await expect(page.getByTestId('session-log-mode')).toHaveValue('default')
  await page.getByTestId('session-log-mode').selectOption('off')
  await page.getByTestId('session-save').click()
  await expect
    .poll(async () => {
      const data = await readJsonFile<{ tree: { config: Record<string, unknown> }[] }>(join(ud, 'sessions.json'))
      const c = data?.tree[0]?.config
      return c && [c.startCommand, c.keepaliveSec, c.sessionLog]
    })
    .toEqual(['tmux attach || tmux', 60, 'off'])

  // Editing again: groups with own values are open, the others stay collapsed
  await page.getByTestId('tree-item-192.0.2.10').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit …' }).click()
  await expect(page.getByTestId('session-start-command')).toHaveValue('tmux attach || tmux')
  await expect(page.getByTestId('session-log-mode')).toHaveValue('off')
  await expect(page.getByTestId('session-notes')).toHaveCount(0)
  await page.screenshot({ path: join(SHOTS, '33-session-editor-customized.png') })
  await page.getByRole('button', { name: 'Cancel' }).click()

  expect(errors).toEqual([])
  await app.close()
})

test('session editor: gray is the default color, also for sessions of earlier versions without a color', async () => {
  const ud = tempUserData()
  const config = { host: '192.0.2.10', port: 22, username: 'alice', auth: 'password', color: 'none', keepaliveSec: 30 }
  await fs.writeFile(join(ud, 'sessions.json'), JSON.stringify({ version: 1, openFolders: [], tree: [{ id: 's1', kind: 'session', name: 'Server', config }] }))
  const { app, page, errors } = await launch(ud)
  await page.getByTestId('tree-item-Server').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const colors = page.getByRole('group', { name: 'Color' }).getByRole('button')
  await expect(colors).toHaveCount(9)
  await expect(colors.first()).toHaveAccessibleName('Gray')
  await expect(colors.first()).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('session-save').click()
  await expect
    .poll(async () => (await readJsonFile<{ tree: { config: { color: string } }[] }>(join(ud, 'sessions.json')))?.tree[0]?.config.color)
    .toBe('gray')
  expect(errors).toEqual([])
  await app.close()
})
