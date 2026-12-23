import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTestServer } from '../support/testServer'
import { expect, launch, quitApp, readJsonFile, SHOTS, tempUserData, terminalText, test } from './helpers'

const MASTER = 'correct horse battery'
const readJson = async (dir: string, file: string): Promise<Record<string, unknown>> => JSON.parse(await fs.readFile(join(dir, file), 'utf8'))
const openSettings = (page: import('@playwright/test').Page): Promise<void> =>
  page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')

test('Default usernames of older versions become credentials, with a default per protocol', async () => {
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
    // The old default applies to both protocols
    await expect(page.getByTestId('tree-item-Windows default')).toHaveAttribute('title', 'tester@192.0.2.11:3389')
    await openSettings(page)
    await page.getByTestId('settings-nav-rdp').click()
    await expect(page.getByTestId('rdp-default-credential').locator('option:checked')).toHaveText('tester')

    // Add credentials with a domain for the Windows hosts
    await page.getByTestId('settings-nav-credentials').click()
    await expect(page.getByTestId('credential-profile')).toHaveCount(1)
    await page.getByTestId('credential-add').click()
    await page.getByTestId('credential-name').fill('Windows admin')
    await page.getByTestId('credential-username').fill('admin')
    await page.getByTestId('credential-domain').fill('CORP')
    await page.getByTestId('credential-save').click()
    await expect(page.getByTestId('credential-profile')).toHaveCount(2)
    await page.screenshot({ path: join(SHOTS, '22-settings-credentials.png') })

    // Making them the RDP default offers to switch only the RDP session that sets this name explicitly
    await page.getByTestId('settings-nav-rdp').click()
    await page.getByTestId('rdp-default-credential').selectOption({ label: 'Windows admin' })
    await expect(page.getByText('1 session has “admin” set explicitly')).toBeVisible()
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByText('1 session now uses the default credentials')).toBeVisible()

    // The SSH default is unchanged
    await page.getByTestId('settings-nav-ssh').click()
    await expect(page.getByTestId('ssh-default-credential').locator('option:checked')).toHaveText('tester')
    await page.getByRole('button', { name: 'Done' }).click()

    await expect
      .poll(async () => {
        const settings = await readJson(ud, 'settings.json')
        const list = settings.credentials as { id: string; username: string; domain: string }[]
        const user = (id: unknown): string => list.find((c) => c.id === id)?.username ?? ''
        return [user(settings.sshCredential), user(settings.rdpCredential), 'defaultUsername' in settings]
      })
      .toEqual(['tester', 'admin', false])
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
    await expect(page.getByRole('dialog', { name: 'Password for admin@192.0.2.11' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()

    // The session editor shows the default of the selected protocol and the domain of the credentials
    await page.getByTestId('tree-item-Windows default').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit …' }).click()
    await expect(page.getByTestId('session-login').locator('option:checked')).toHaveText('Default (Windows admin)')
    await expect(page.getByTestId('session-domain')).toHaveAttribute('placeholder', 'From the credentials (CORP)')
    await expect(page.getByTestId('session-username')).toHaveCount(0)
    await page.getByRole('radio', { name: 'SSH (terminal)' }).click()
    await expect(page.getByTestId('session-login').locator('option:checked')).toHaveText('Default (tester)')

    // A session can select other credentials, or use its own username
    await page.getByRole('radio', { name: 'RDP (Remote Desktop)' }).click()
    await page.getByTestId('session-login').selectOption({ label: 'tester' })
    await page.getByTestId('session-save').click()
    await expect(page.getByTestId('tree-item-Windows default')).toHaveAttribute('title', 'tester@192.0.2.11:3389')

    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
  }
})

test('Saved credentials sign in without asking, but never for a session with its own username', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'domain-pw' })
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  try {
    // Credentials with a password (the first saved password sets up the master password)
    await expect(page.getByTestId('empty-new-session')).toBeVisible()
    await openSettings(page)
    await page.getByTestId('settings-nav-credentials').click()
    await page.getByTestId('credential-add').click()
    await page.getByTestId('credential-username').fill('tester')
    await page.getByTestId('credential-password').fill('domain-pw')
    await page.getByTestId('credential-save').click()
    await page.getByTestId('master-new').fill(MASTER)
    await page.getByTestId('master-repeat').fill(MASTER)
    await page.getByTestId('master-setup-submit').click()
    await expect(page.getByTestId('credential-profile')).toContainText('Password saved')
    await page.getByTestId('settings-nav-ssh').click()
    await page.getByTestId('ssh-default-credential').selectOption({ label: 'tester' })
    await page.getByRole('button', { name: 'Done' }).click()

    // A session without a username uses them, including the password
    await page.getByTestId('empty-new-session').click()
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-name').fill('Domain host')
    await expect(page.getByTestId('session-login').locator('option:checked')).toHaveText('Default (tester)')
    await page.getByTestId('session-save-connect').click()
    await page.getByTestId('hostkey-accept').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome to the test server')
    await expect(page.getByTestId('prompt-password')).toHaveCount(0)

    // With its own username, the session asks for its own password
    await page.getByTestId('tree-item-Domain host').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit …' }).click()
    await page.getByTestId('session-login').selectOption({ label: 'Username of this session' })
    await page.getByTestId('session-save').click()
    await expect(page.getByText('Enter a username.')).toBeVisible()
    await page.getByTestId('session-username').fill('tester')
    await page.getByTestId('session-save-connect').click()
    await expect(page.getByTestId('prompt-password')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()

    // Deleting the credentials deletes their password
    await openSettings(page)
    await page.getByTestId('settings-nav-credentials').click()
    await page.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText('The saved password is deleted.')).toBeVisible()
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByTestId('credential-profile')).toHaveCount(0)
    await expect
      .poll(async () => Object.keys((await readJsonFile<{ entries: Record<string, unknown> }>(join(ud, 'secrets.json')))?.entries ?? { x: 1 }))
      .toEqual([])

    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
