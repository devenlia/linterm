import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTestServer } from '../support/testServer'
import { expect, launch, quitApp, SHOTS, tempUserData, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

async function writeActions(ud: string): Promise<void> {
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [
        { id: 'a1', name: 'Restart web server', description: 'Restarts the web server', script: 'echo restart\n', files: [], params: [], sudo: true },
        { id: 'a2', name: 'Collect diagnostics', description: '', script: 'uptime\n', files: [], params: [], sudo: false }
      ]
    })
  )
}

test('Actions: listed in the settings, which open the actions manager', async () => {
  const ud = tempUserData()
  await writeActions(ud)
  const { app, page, errors } = await launch(ud)
  try {
    // The shortcut only works once the window shows its content (the first test of a run starts slowest)
    await expect(page.getByTestId('empty-local')).toBeVisible()
    await page.keyboard.press(`${mod}+Comma`)
    await page.getByTestId('settings-nav-actions').click()
    await expect(page.getByTestId('settings-page')).toHaveAttribute('data-page', 'actions')
    const selection = await page.getByTestId('settings-nav-actions').evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor)
    await expect(page.getByTestId('settings-action')).toHaveCount(2)
    await expect(page.getByTestId('settings-actions-run')).toContainText('Run action')
    await page.screenshot({ path: join(SHOTS, '24-actions-settings.png') })

    // An action opens the manager with that action selected; the settings close
    await page.getByTestId('settings-action').nth(1).click()
    await expect(page.getByTestId('action-title')).toHaveText('Collect diagnostics')
    await expect(page.getByTestId('settings-page')).toHaveCount(0)
    // The selected action is marked like the selected page in the settings
    await expect(page.getByRole('option', { name: 'Collect diagnostics' })).toHaveCSS('background-color', selection)
    await page.getByTestId('actions-done').click()

    // The search finds the page, and the button opens the manager
    await page.keyboard.press(`${mod}+Comma`)
    await page.getByTestId('settings-search').fill('right-click')
    await expect(page.getByTestId('settings-section-actionsRun')).toBeVisible()
    await page.getByTestId('settings-search').fill('')
    await page.getByTestId('settings-nav-actions').click()
    await page.getByTestId('settings-manage-actions').click()
    await expect(page.getByTestId('action-title')).toHaveText('Restart web server')
    await page.getByTestId('actions-done').click()

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('Actions: the toolbar button runs an action on the session of the active tab', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-remote-')), password: 'pw' })
  const ud = tempUserData()
  await writeActions(ud)
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        {
          id: 's1',
          kind: 'session',
          name: 'web-01',
          config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 }
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    // No SSH tab: no button
    await expect(page.getByTestId('toolbar-actions')).toHaveCount(0)

    await page.getByTestId('tree-item-web-01').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()

    await page.getByTestId('toolbar-actions').click()
    await expect(page.getByTestId('toolbar-run-action-Collect diagnostics')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '25-actions-toolbar.png') })
    await page.getByTestId('toolbar-run-action-Restart web server').click()
    await expect(page.getByTestId('run-action-targets')).toHaveText('web-01')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('run-action-targets')).toHaveCount(0)

    // "Manage actions …" opens the manager
    await page.getByTestId('toolbar-actions').click()
    await page.getByTestId('toolbar-manage-actions').click()
    await expect(page.getByTestId('action-item')).toHaveCount(2)
    await page.getByTestId('actions-done').click()

    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
