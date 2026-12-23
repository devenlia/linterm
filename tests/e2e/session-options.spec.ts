import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, quitApp, readJsonFile, SHOTS, tempUserData } from './helpers'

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

test('session colors: sessions without a color of their own follow the default colors of the settings', async () => {
  const ud = tempUserData()
  const session = (id: string, protocol: string, color?: string) => ({
    id,
    kind: 'session',
    name: id,
    config: { protocol, host: '192.0.2.10', port: 22, username: 'alice', auth: 'password', color, keepaliveSec: 30 }
  })
  const tree = [session('old', 'ssh', 'none'), session('desk', 'rdp'), session('prod', 'ssh', 'red')]
  await fs.writeFile(join(ud, 'sessions.json'), JSON.stringify({ version: 1, openFolders: [], tree }))
  const { app, page, errors } = await launch(ud)
  const symbol = (id: string) => page.getByTestId(`tree-item-${id}`).locator('[data-testid^="session-type"] svg')
  const GRAY = 'rgb(148, 163, 184)'
  const BLUE = 'rgb(59, 130, 246)'
  const PURPLE = 'rgb(168, 85, 247)'
  const RED = 'rgb(239, 68, 68)'
  await expect(symbol('old')).toHaveCSS('color', GRAY)
  await expect(symbol('desk')).toHaveCSS('color', BLUE)
  await expect(symbol('prod')).toHaveCSS('color', RED)

  // The open tab changes as well
  await page.getByTestId('open-local').click()
  const face = page.getByTestId('tab-0').locator('.tab-face')
  await expect(face).toHaveAttribute('style', /#14b8a6/)

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-appearance').click()
  const defaults = page.getByTestId('settings-section-defaultColors')
  await defaults.getByRole('group', { name: 'SSH' }).getByRole('button', { name: 'Purple' }).click()
  await defaults.getByRole('group', { name: 'Local terminal' }).getByRole('button', { name: 'Orange' }).click()
  await page.screenshot({ path: join(SHOTS, 'default-colors.png') })
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(symbol('old')).toHaveCSS('color', PURPLE)
  await expect(symbol('desk')).toHaveCSS('color', BLUE)
  await expect(symbol('prod')).toHaveCSS('color', RED)
  await expect(face).toHaveAttribute('style', /#f97316/)

  // A color of its own, and back to the default
  const saved = async (): Promise<unknown> =>
    (await readJsonFile<{ tree: { id: string; config: { color?: string } }[] }>(join(ud, 'sessions.json')))?.tree.find((n) => n.id === 'old')?.config.color ?? 'default'
  const select = async (from: string, to: string): Promise<void> => {
    await page.getByTestId('tree-item-old').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    const colors = page.getByRole('group', { name: 'Color' })
    await expect(colors.getByRole('button', { name: from })).toHaveAttribute('aria-pressed', 'true')
    await colors.getByRole('button', { name: to }).click()
    await page.screenshot({ path: join(SHOTS, `session-color-${to}.png`) })
    await page.getByTestId('session-save').click()
  }
  await select('Default', 'Green')
  await expect.poll(saved).toBe('green')
  await expect(symbol('old')).toHaveCSS('color', 'rgb(34, 197, 94)')
  await select('Green', 'Default')
  await expect.poll(saved).toBe('default')
  await expect(symbol('old')).toHaveCSS('color', PURPLE)

  expect(errors).toEqual([])
  await quitApp(app, page)
})
