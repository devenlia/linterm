import { mkdtempSync, promises as fs, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { startTestServer } from '../support/testServer'
import { expect, launch, readJsonFile, SHOTS, tempUserData, test } from './helpers'

/** Terminaltext eines Tabs (über seine Bereichs-ID). */
async function paneText(page: Page, paneId: string): Promise<string> {
  return page.evaluate((id) => (globalThis as unknown as { __linterm: { text(id: string): string } }).__linterm.text(id), paneId)
}

/** Bereichs-ID des aktiven Terminals */
async function activePane(page: Page): Promise<string> {
  const id = await page.locator('[data-pane-active="true"]').first().getAttribute('data-testid')
  return id!.replace(/^pane-/, '')
}

async function answerConnectPrompts(page: Page): Promise<void> {
  // Host-Schlüssel nur beim ersten Mal; Passwort jedes Mal (Test ohne Schlüsselbund)
  const accept = page.getByTestId('hostkey-accept')
  const pw = page.getByTestId('prompt-password')
  await expect(accept.or(pw)).toBeVisible()
  if (await accept.isVisible()) await accept.click()
  await pw.fill('pw')
  await page.getByTestId('prompt-submit').click()
}

// The test server emulates a Linux host through a local POSIX shell, which Windows does not have
test.skip(process.platform === 'win32', 'needs a POSIX shell to emulate the remote host')

test('Aktion: Skript mit Datei und sudo auf einem Host und auf einem ganzen Ordner', async () => {
  const root = mkdtempSync(join(tmpdir(), 'linterm-act-e2e-'))
  const local = mkdtempSync(join(tmpdir(), 'linterm-act-local-'))
  await fs.writeFile(join(local, 'install.sh'), 'echo "installiere fuer master $1"\n')
  const server = await startTestServer({ root, password: 'pw', realExec: {}, sudoPassword: 'sudo-pw' })
  const ud = tempUserData()
  const session = (name: string) => ({
    id: `s-${name}`,
    kind: 'session',
    name,
    config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 }
  })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: ['f1'],
      tree: [session('web-01'), { id: 'f1', kind: 'folder', name: 'Neue Hosts', children: [session('neu-01'), session('neu-02')] }]
    })
  )
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [
        {
          id: 'a1',
          name: 'Minion',
          description: 'Testaktion',
          script: '#!/bin/sh\nset -e\nsh ./install.sh "$MASTER"\necho "root=$FAKE_SUDO_ACTIVE"\necho "folder=[$LINTERM_FOLDER] session=$LINTERM_SESSION"\n',
          files: [join(local, 'install.sh')],
          params: [{ name: 'MASTER', label: 'Master', default: 'salt' }],
          sudo: true
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    // 1. Einzelner Host über das Kontextmenü
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Minion').click()
    await expect(page.getByTestId('run-action-targets')).toHaveText('web-01')
    await page.getByTestId('run-param-MASTER').fill('salt.example')
    await page.screenshot({ path: join(SHOTS, '20-aktion-start.png') })
    await page.getByTestId('run-action-submit').click()

    await answerConnectPrompts(page)
    // sudo-Abfrage
    await page.getByTestId('prompt-sudo-password').fill('sudo-pw')
    await page.getByTestId('prompt-sudo-submit').click()

    await expect(page.getByTestId('action-state-ok')).toBeVisible({ timeout: 15_000 })
    const pane = await activePane(page)
    const text = await paneText(page, pane)
    expect(text).toContain('installiere fuer master salt.example')
    expect(text).toContain('root=1')
    expect(text).toContain('folder=[] session=web-01')
    expect(text).toContain('“Minion” completed successfully.')
    expect(text).not.toContain('linterm-')
    await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'Minion · web-01')
    await page.screenshot({ path: join(SHOTS, '21-aktion-fertig.png') })

    // Enter → erneut ausführen (sudo-Passwort ist für diese Verbindung bekannt → keine Abfrage)
    await page.locator(`[data-testid="pane-${pane}"] .xterm`).click()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await paneText(page, pane)).split('completed successfully').length - 1, { timeout: 15_000 }).toBe(2)
    expect(readdirSync(root).filter((n) => n.startsWith('linterm-action.'))).toEqual([])

    // Esc schließt den beendeten Tab
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tab-0')).toHaveCount(0)

    // 2. Ganzer Ordner → zwei Tabs
    await page.getByTestId('tree-item-Neue Hosts').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Minion').click()
    await expect(page.getByTestId('run-action-targets')).toHaveText('neu-01, neu-02')
    await page.getByTestId('run-action-submit').click()
    // Both connections ask at the same time, each for its login in its own tab. Answering one shows the tab of
    // the next one, so only the login in the visible tab counts. The question for the sudo password is a dialog
    // on top of the tabs and has to be answered first.
    const login = page.getByTestId('prompt-password').filter({ visible: true })
    const deadline = Date.now() + 30_000
    while ((await page.getByTestId('action-state-ok').count()) < 2) {
      if (Date.now() > deadline) throw new Error('Aktionen auf dem Ordner wurden nicht fertig')
      if (await page.getByTestId('prompt-sudo-password').isVisible()) {
        await page.getByTestId('prompt-sudo-password').fill('sudo-pw')
        await page.getByTestId('prompt-sudo-submit').click()
      } else if (await login.isVisible()) {
        await login.fill('pw')
        // Not click(): the sudo dialog of the other connection can open at any moment and would cover the button
        await page.getByTestId('prompt-submit').filter({ visible: true }).dispatchEvent('click')
      } else {
        await page.waitForTimeout(100)
      }
    }
    await expect(page.getByTestId('action-state-failed')).toHaveCount(0)
    const folderTexts = await page.evaluate(() => {
      const lt = (globalThis as unknown as { __linterm: { panes(): { paneId: string }[]; text(id: string): string } }).__linterm
      return lt.panes().map((p) => lt.text(p.paneId))
    })
    expect(folderTexts.filter((t) => t.includes('folder=[Neue Hosts] session=neu-0'))).toHaveLength(2)
    await page.screenshot({ path: join(SHOTS, '22-aktion-ordner.png') })

    // 3. Manage: create an action from the template (name and description first, then the editor)
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('manage-actions').click()
    await page.getByTestId('action-new').click()
    await page.getByTestId('action-new-updates').click()
    await expect(page.getByTestId('action-details-name')).toHaveValue('Install system updates')
    await page.getByTestId('action-details-submit').click()
    await expect(page.getByTestId('action-title')).toHaveText('Install system updates')
    await expect(page.getByTestId('action-item')).toHaveCount(2)
    // The template's only variable is a parameter
    await expect(page.getByTestId('action-params').locator('[data-testid^="action-param-label-"]')).toHaveCount(1)
    await expect(page.getByTestId('action-param-REBOOT')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '23-aktionen-verwalten.png') })

    // 4. A new action: every variable of the script becomes a parameter automatically
    await page.getByTestId('action-new').click()
    await page.getByTestId('action-details-name').fill('Deploy app')
    await page.getByTestId('action-details-description').fill('Deploys the application.')
    await page.getByTestId('action-details-submit').click()
    await expect(page.getByTestId('action-title')).toHaveText('Deploy app')
    await expect(page.getByTestId('action-description')).toHaveText('Deploys the application.')
    const script = page.getByTestId('action-script')
    await script.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Delete')
    await script.fill('#!/bin/sh\necho "$LINTERM_HOST $TARGET_VERSION ${PORT:-8080}"\nOUT=x\necho "$OUT $OS_ID"\n')
    await expect(page.getByTestId('action-language')).toHaveText('Shell')
    await expect(page.getByTestId('action-param-TARGET_VERSION')).toBeVisible()
    await expect(page.getByTestId('action-param-default-PORT')).toHaveValue('8080')
    await expect(page.getByTestId('action-param-OUT')).toHaveCount(0)
    await expect(page.getByTestId('action-param-LINTERM_HOST')).toHaveCount(0)
    // A variable that is not a parameter (e.g. set by a sourced file) can be excluded and restored
    await page.getByTestId('action-param-remove-OS_ID').click()
    await expect(page.getByTestId('action-param-OS_ID')).toHaveCount(0)
    await expect(page.getByTestId('action-restore-OS_ID')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '24-aktion-variablen-erkannt.png') })
    // Name and description are changed with the edit button
    await page.getByTestId('action-edit').click()
    await page.getByTestId('action-details-name').fill('Deploy application')
    await page.getByTestId('action-details-submit').click()
    await expect(page.getByTestId('action-title')).toHaveText('Deploy application')
    await page.getByTestId('actions-done').click()
    await expect
      .poll(async () => (await readJsonFile<{ actions: { name: string; params: unknown[]; ignoredVars?: string[] }[] }>(join(ud, 'actions.json')))?.actions[2])
      .toMatchObject({
        name: 'Deploy application',
        params: [
          { name: 'TARGET_VERSION', label: 'Target version', default: '' },
          { name: 'PORT', label: 'Port', default: '8080' }
        ],
        ignoredVars: ['OS_ID']
      })

    expect(errors).toEqual([])
  } catch (err) {
    // Bei Fehlern den Inhalt aller Terminals ausgeben (erleichtert die Diagnose)
    const texts = await page.evaluate(() => {
      const lt = (globalThis as unknown as { __linterm: { panes(): { paneId: string }[]; text(id: string): string } }).__linterm
      return lt.panes().map((p) => lt.text(p.paneId).trim())
    })
    console.log('Terminals:\n' + texts.join('\n-----\n'))
    throw err
  } finally {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
})

test('Action: secret parameter is masked, saved encrypted and used again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'linterm-act-secret-e2e-'))
  const out = join(root, 'token-seen.txt')
  const server = await startTestServer({ root, password: 'pw', realExec: {} })
  const ud = tempUserData()
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      tree: [{ id: 's-web', kind: 'session', name: 'web-01', config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [
        {
          id: 'a1',
          name: 'Deploy',
          description: '',
          script: `#!/bin/sh\nset -e\nprintf '%s\\n' "$API_TOKEN" >> '${out}'\necho "token=$API_TOKEN"\n`,
          files: [],
          params: [{ name: 'API_TOKEN', label: 'API token', default: '', secret: true }],
          sudo: false
        }
      ]
    })
  )
  const TOKEN = 'tok-9f8e7d6c5b'
  const TOKEN2 = 'tok-1a2b3c4d5e'
  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Deploy').click()
    // No value and nothing saved: cannot run
    await expect(page.getByTestId('run-action-submit')).toBeDisabled()
    await expect(page.getByTestId('run-param-API_TOKEN')).toHaveAttribute('type', 'password')
    await page.getByTestId('run-param-API_TOKEN').fill(TOKEN)
    await page.getByTestId('run-param-save-API_TOKEN').getByRole('checkbox').check()
    await page.screenshot({ path: join(SHOTS, '24-action-secret.png') })
    await page.getByTestId('run-action-submit').click()
    // Saving needs a master password (first use)
    await page.getByTestId('master-new').fill('master-password-1')
    await page.getByTestId('master-repeat').fill('master-password-1')
    await page.getByTestId('master-setup-submit').click()

    await answerConnectPrompts(page)
    await expect(page.getByTestId('action-state-ok')).toBeVisible({ timeout: 15_000 })
    const pane = await activePane(page)
    expect(await paneText(page, pane)).toContain('token=***')
    expect(await paneText(page, pane)).not.toContain(TOKEN)

    // Run again with Enter: the entered value is still available in this tab
    await page.locator(`[data-testid="pane-${pane}"] .xterm`).click()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await paneText(page, pane)).split('completed successfully').length - 1, { timeout: 15_000 }).toBe(2)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tab-0')).toHaveCount(0)

    // Run from the menu again: leave empty to use the saved value
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Deploy').click()
    await expect(page.getByTestId('run-param-saved-API_TOKEN')).toBeVisible()
    await expect(page.getByTestId('run-param-API_TOKEN')).toHaveCount(0)
    await page.getByTestId('run-action-submit').click()
    await answerConnectPrompts(page)
    await expect(page.getByTestId('action-state-ok')).toBeVisible({ timeout: 15_000 })
    expect(await paneText(page, await activePane(page))).toContain('token=***')
    await page.locator(`[data-testid="pane-${await activePane(page)}"] .xterm`).click()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tab-0')).toHaveCount(0)

    // The saved value is shown and replaced in the editor
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('manage-actions').click()
    await expect(page.getByTestId('action-param-saved-API_TOKEN')).toBeVisible()
    await page.getByTestId('action-param-change-API_TOKEN').click()
    await page.getByTestId('secret-value-input').fill(TOKEN2)
    await page.getByTestId('secret-value-save').click()
    await expect(page.getByTestId('secret-value-input')).toHaveCount(0)
    await page.screenshot({ path: join(SHOTS, '24-action-secret-editor.png') })
    await page.getByTestId('actions-done').click()
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Deploy').click()
    await page.getByTestId('run-action-submit').click()
    await answerConnectPrompts(page)
    await expect(page.getByTestId('action-state-ok')).toBeVisible({ timeout: 15_000 })

    // The script received the real value each time; no file in the user data folder holds it in plain text
    expect((await fs.readFile(out, 'utf8')).trim().split('\n')).toEqual([TOKEN, TOKEN, TOKEN, TOKEN2])
    for (const name of await fs.readdir(ud)) {
      const p = join(ud, name)
      // Only regular files (Chromium keeps symlinks such as SingletonCookie here)
      if ((await fs.lstat(p)).isFile()) {
        expect(await fs.readFile(p, 'utf8'), name).not.toContain(TOKEN)
        expect(await fs.readFile(p, 'utf8'), name).not.toContain(TOKEN2)
      }
    }
    const actions = await readJsonFile<{ actions: { params: { secret?: boolean; default: string }[] }[] }>(join(ud, 'actions.json'))
    expect(actions?.actions[0]?.params[0]).toMatchObject({ secret: true, default: '' })
    expect(errors).toEqual([])
  } finally {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
})

test('Action: a required parameter blocks the run until it has a value, an empty one is passed as empty', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-act-required-e2e-')), password: 'pw', realExec: {} })
  const ud = tempUserData()
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      tree: [{ id: 's-web', kind: 'session', name: 'web-01', config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [
        {
          id: 'a1',
          name: 'Deploy',
          description: '',
          script: '#!/bin/sh\nFROM_HOST=from-host\nexport FROM_HOST\necho "target=$TARGET mode=[$MODE] host=$FROM_HOST"\n',
          files: [],
          params: [],
          sudo: false
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    // The editor creates TARGET and MODE; TARGET becomes required
    await page.getByTestId('new-menu').click()
    await page.getByTestId('open-actions').click()
    await expect(page.getByTestId('action-param-TARGET')).toBeVisible()
    await expect(page.getByTestId('action-param-MODE')).toBeVisible()
    await page.getByTestId('action-param-required-TARGET').click()
    await expect(page.getByTestId('action-param-required-TARGET')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('actions-done').click()
    await expect
      .poll(async () => (await readJsonFile<{ actions: { params: { name: string; required?: boolean }[] }[] }>(join(ud, 'actions.json')))?.actions[0]?.params)
      .toEqual([expect.objectContaining({ name: 'TARGET', required: true }), expect.not.objectContaining({ required: true })])

    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Deploy').click()
    await expect(page.getByTestId('run-action-submit')).toBeDisabled()
    await page.getByTestId('run-param-TARGET').fill('web')
    await expect(page.getByTestId('run-action-submit')).toBeEnabled()
    // MODE stays empty on purpose: it is set to an empty value
    await page.getByTestId('run-action-submit').click()
    await answerConnectPrompts(page)
    await expect(page.getByTestId('action-state-ok')).toBeVisible({ timeout: 15_000 })
    expect(await paneText(page, await activePane(page))).toContain('target=web mode=[] host=from-host')
    expect(errors).toEqual([])
  } finally {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
})

test('Action: a default can use session variables, and a secret parameter can be optional', async () => {
  const server = await startTestServer({ root: mkdtempSync(join(tmpdir(), 'linterm-act-builtin-e2e-')), password: 'pw', realExec: {} })
  const ud = tempUserData()
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      tree: [{ id: 's-web', kind: 'session', name: 'web-01', config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [{ id: 'a1', name: 'Register', description: '', script: '#!/bin/sh\necho "name=[$AGENT_NAME] pw=[$PROXY_PW]"\n', files: [], params: [], sudo: false }]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('new-menu').click()
    await page.getByTestId('open-actions').click()
    // The full name stays visible in the row
    await expect(page.getByTestId('action-param-title-AGENT_NAME')).toHaveText('AGENT_NAME')
    await page.getByTestId('action-param-default-AGENT_NAME').fill('agent-')
    await page.getByTestId('action-param-var-AGENT_NAME').click()
    await page.getByTestId('builtin-var-LINTERM_SESSION').click()
    await expect(page.getByTestId('action-param-default-AGENT_NAME')).toHaveValue('agent-${LINTERM_SESSION}')

    // A new secret parameter is required; it can be made optional
    await page.getByTestId('action-param-secret-PROXY_PW').click()
    await expect(page.getByTestId('action-param-secret-PROXY_PW')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('action-param-required-PROXY_PW')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('action-param-required-PROXY_PW').click()
    await expect(page.getByTestId('action-param-required-PROXY_PW')).toHaveAttribute('aria-pressed', 'false')
    await page.getByTestId('actions-done').click()
    await expect
      .poll(async () => (await readJsonFile<{ actions: { params: object[] }[] }>(join(ud, 'actions.json')))?.actions[0]?.params)
      .toEqual([
        expect.objectContaining({ name: 'AGENT_NAME', default: 'agent-${LINTERM_SESSION}' }),
        expect.objectContaining({ name: 'PROXY_PW', secret: true, required: false })
      ])

    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('action-submenu').click()
    await page.getByTestId('run-action-Register').click()
    await expect(page.getByTestId('run-param-AGENT_NAME')).toHaveValue('agent-${LINTERM_SESSION}')
    // The optional secret may stay empty
    await expect(page.getByTestId('run-action-submit')).toBeEnabled()
    await page.getByTestId('run-action-submit').click()
    await answerConnectPrompts(page)
    await expect(page.getByTestId('action-state-ok')).toBeVisible({ timeout: 15_000 })
    expect(await paneText(page, await activePane(page))).toContain('name=[agent-web-01] pw=[]')
    expect(errors).toEqual([])
  } finally {
    const closed = app.waitForEvent('close')
    await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
    const ok = page.getByTestId('confirm-ok')
    if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
    await closed
    await server.close()
  }
})
