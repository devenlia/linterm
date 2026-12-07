import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, SHOTS, tempUserData } from './helpers'

const readJson = async (dir: string, file: string): Promise<Record<string, unknown>> => JSON.parse(await fs.readFile(join(dir, file), 'utf8'))

test('Separate default usernames for SSH and RDP sessions', async () => {
  // Settings from a version with one default username for all sessions
  const ud = tempUserData({ updateCheck: 'off', defaultUsername: 'tester' })
  const rdp = { protocol: 'rdp', host: '192.0.2.10', port: 3389, auth: 'password', rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        { id: 'r1', kind: 'session', name: 'Windows', config: { ...rdp, username: 'admin' } },
        { id: 'r2', kind: 'session', name: 'Windows default', config: { ...rdp, host: '192.0.2.11', username: '' } },
        { id: 's1', kind: 'session', name: 'Linux admin', config: { host: '192.0.2.20', port: 22, username: 'admin', auth: 'password' } },
        { id: 's2', kind: 'session', name: 'Linux default', config: { host: '192.0.2.21', port: 22, username: '', auth: 'password' } }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    // RDP sessions keep the previous default until the RDP default is changed
    await expect(page.getByTestId('tree-item-Windows default')).toHaveAttribute('title', 'tester@192.0.2.11:3389')
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByRole('radio', { name: 'RDP' }).click()
    await expect(page.getByTestId('rdp-default-username')).toHaveValue('tester')
    await page.screenshot({ path: join(SHOTS, '22-settings-rdp.png') })

    // Changing it offers to switch only the RDP session that sets this name explicitly
    await page.getByTestId('rdp-default-username').fill('admin')
    await page.getByTestId('rdp-default-username').press('Enter')
    await expect(page.getByText('1 session has “admin” set explicitly')).toBeVisible()
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByText('1 session now uses the default username')).toBeVisible()

    // The SSH default is unchanged
    await page.getByRole('radio', { name: 'SSH & Keys' }).click()
    await expect(page.getByTestId('default-username')).toHaveValue('tester')
    await page.getByRole('button', { name: 'Done' }).click()

    await expect
      .poll(async () => {
        const settings = await readJson(ud, 'settings.json')
        return [settings.defaultUsername, settings.rdpDefaultUsername]
      })
      .toEqual(['tester', 'admin'])
    await expect
      .poll(async () => {
        const tree = (await readJson(ud, 'sessions.json')).tree as { name: string; config: { username: string } }[]
        return tree.map((n) => `${n.name}=${n.config.username}`)
      })
      .toEqual(['Windows=', 'Windows default=', 'Linux admin=admin', 'Linux default='])

    await expect(page.getByTestId('tree-item-Windows default')).toHaveAttribute('title', 'admin@192.0.2.11:3389')
    await expect(page.getByTestId('tree-item-Linux default')).toHaveAttribute('title', 'tester@192.0.2.21:22')

    // Connecting uses the RDP default
    await page.getByTestId('tree-item-Windows default').dblclick()
    await expect(page.getByText('Password for admin@192.0.2.11')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()

    // The session editor shows the default of the selected protocol
    await page.getByTestId('tree-item-Windows default').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit …' }).click()
    await expect(page.getByTestId('session-username')).toHaveAttribute('placeholder', 'Default (admin)')
    await page.getByRole('radio', { name: 'SSH (terminal)' }).click()
    await expect(page.getByTestId('session-username')).toHaveAttribute('placeholder', 'Default (tester)')

    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
  }
})
