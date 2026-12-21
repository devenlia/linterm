import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { onPath } from '../support/platform'
import { expect, launch, tempUserData, test } from './helpers'

test.skip(!onPath('openssl'), 'needs openssl for the test certificate')

// Runs in the page (the test project has no DOM types)
const fakeFiles = (page: Page, termId: string): Promise<void> => page.evaluate(`window.__lintermRdp.fakeFiles(${JSON.stringify(termId)}, [])`)
const rdpLog = (page: Page): Promise<string[]> => page.evaluate<string[]>('window.__lintermRdp.log()')

/**
 * Windows actions on an RDP session. The fake server never completes an RDP connection, so the copy to the
 * remote desktop uses the stand-in for IronRDP's file transfer (window.__lintermRdp in test mode).
 * PowerShell Remoting itself is covered by the unit tests (tests/unit/remoting.test.ts).
 */
test('Actions: a Windows action is offered on RDP sessions and copied to the remote desktop', async () => {
  const { key, cert } = selfSignedCert('win-actions')
  const server = await startFakeRdp({ protocol: 2, key, cert })
  const ud = tempUserData({ updateCheck: 'off', rdpCaptureSystemKeys: false })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        {
          id: 'r1',
          kind: 'session',
          name: 'Windows',
          config: { protocol: 'rdp', host: '127.0.0.1', port: server.port, username: 'alice', auth: 'password', color: 'blue', keepaliveSec: 30, rdpClipboard: true }
        }
      ]
    })
  )
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [
        { id: 'u1', name: 'Shell only', description: '', script: 'echo hi', files: [], params: [], sudo: false },
        {
          id: 'w1',
          name: 'Restart service',
          description: '',
          script: 'Restart-Service -Name $env:SERVICE',
          files: [],
          params: [{ name: 'SERVICE', label: 'Service', default: 'Spooler' }],
          sudo: false,
          platform: 'windows'
        },
        {
          id: 'w2',
          name: 'Register agent',
          description: '',
          script: 'Write-Output $env:TOKEN',
          files: [],
          params: [{ name: 'TOKEN', label: 'Token', default: '', secret: true }],
          sudo: false,
          platform: 'windows'
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    // Without a connected remote desktop, the copy is not possible
    await page.getByTestId('tree-item-Windows').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await expect(page.getByTestId('run-action-Shell only')).toHaveCount(0)
    await page.getByTestId('run-action-Restart service').click()
    await expect(page.getByTestId('run-action-targets')).toHaveText('Windows')
    const mode = page.getByTestId('run-action-mode')
    if (process.platform === 'win32') await mode.getByRole('radio', { name: 'Copy to remote desktop', exact: true }).click()
    else await expect(mode).toHaveCount(0)
    await expect(page.getByTestId('run-action-desktop-error')).toContainText('Connect to the remote desktop of the session first.')
    await expect(page.getByTestId('run-action-submit')).toBeDisabled()
    await page.keyboard.press('Escape')

    // Connect the remote desktop
    await page.getByTestId('tree-item-Windows').dblclick()
    await page.getByTestId('prompt-password').fill('secret')
    await page.getByTestId('prompt-submit').click()
    await page.getByTestId('hostkey-accept').click()
    await expect
      .poll(() => page.evaluate<boolean>(`!!document.querySelector('iron-remote-desktop')?.shadowRoot?.querySelector('canvas')`), { timeout: 15_000 })
      .toBe(true)
    const testId = await page.locator('[data-testid^="pane-"]').first().getAttribute('data-testid')
    await fakeFiles(page, testId!.slice('pane-'.length))

    await page.getByTestId('tree-item-Windows').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Restart service').click()
    if (process.platform === 'win32') await page.getByTestId('run-action-mode').getByRole('radio', { name: 'Copy to remote desktop', exact: true }).click()
    await expect(page.getByTestId('run-action-desktop-error')).toHaveCount(0)
    await page.getByTestId('run-param-SERVICE').fill('W32Time')
    await page.getByTestId('run-action-submit').click()
    const folder = 'LinTerm-Restart-service'
    await expect
      .poll(() => rdpLog(page))
      .toEqual([`upload:${folder},${folder}\\run.cmd,${folder}\\run.ps1,${folder}\\linterm-action.ps1`])
    await expect(page.getByText(`The folder “${folder}” is on the clipboard of the remote computer.`)).toBeVisible()

    // An action with a secret parameter is copied without the value, after a confirmation
    await page.getByTestId('tree-item-Windows').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Register agent').click()
    if (process.platform === 'win32') await page.getByTestId('run-action-mode').getByRole('radio', { name: 'Copy to remote desktop', exact: true }).click()
    await expect(page.getByTestId('run-action-desktop-secrets')).toBeVisible()
    await expect(page.getByTestId('run-param-remote-TOKEN')).toContainText('Requested on the remote desktop when the action starts.')
    await page.getByTestId('run-action-submit').click()
    await expect(page.getByTestId('confirm-ok')).toHaveText('Copy without secret values')
    await page.getByTestId('confirm-ok').click()
    const folder2 = 'LinTerm-Register-agent'
    await expect
      .poll(async () => (await rdpLog(page)).at(-1))
      .toBe(`upload:${folder2},${folder2}\\run.cmd,${folder2}\\run.ps1,${folder2}\\linterm-action.ps1`)

    // The action editor: Windows template with the platform selected
    await page.getByTestId('tree-item-Windows').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('manage-actions').click()
    // The list is grouped by platform, so actions with the same name can be told apart
    await expect(page.getByTestId('action-group-unix')).toContainText('Linux and Unix')
    await expect(page.getByTestId('action-group-unix')).toContainText('Shell only')
    await expect(page.getByTestId('action-group-windows')).toContainText('Restart service')
    await page.getByTestId('action-new').click()
    await page.getByTestId('action-new-windows-info').click()
    await expect(page.getByTestId('action-details-name')).toHaveValue('Show Windows system information')
    await page.getByTestId('action-details-submit').click()
    await expect(page.getByTestId('action-title')).toHaveText('Show Windows system information')
    await expect(page.getByTestId('action-platform').getByRole('radio', { name: 'Windows (PowerShell)', exact: true })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('action-language')).toHaveText('PowerShell')
    // A new Windows action is listed under Windows, and moving it up stays inside the group
    await expect(page.getByTestId('action-group-windows').getByTestId('action-item')).toHaveText(['Restart service', 'Register agent', 'Show Windows system information'])
    await page.getByRole('button', { name: 'Move up' }).click()
    await expect(page.getByTestId('action-group-windows').getByTestId('action-item')).toHaveText(['Restart service', 'Show Windows system information', 'Register agent'])
    await page.getByRole('button', { name: 'Move down' }).click()
    await expect(page.getByRole('button', { name: 'Move down' })).toBeDisabled()
    // $env:NAME becomes a parameter automatically
    const script = page.getByTestId('action-script')
    await script.click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.insertText('Write-Output $env:SHARE_PATH\n')
    await expect(page.getByTestId('action-param-SHARE_PATH')).toBeVisible()
    await expect(page.getByTestId('action-param-COMPUTERNAME')).toHaveCount(0)
    await page.getByTestId('actions-done').click()
    await expect
      .poll(async () => JSON.parse(await fs.readFile(join(ud, 'actions.json'), 'utf8')).actions.at(-1))
      .toMatchObject({ platform: 'windows', params: [{ name: 'SHARE_PATH', label: 'Share path', default: '' }] })

    expect(errors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})
