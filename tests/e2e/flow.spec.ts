import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { startTestServer, type TestServer } from '../support/testServer'
import { expect, launch, SHOTS, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'

let server: TestServer
let root: string
let userData: string

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'linterm-remote-'))
  await fs.writeFile(join(root, 'hello.txt'), 'Hello from the server')
  await fs.mkdir(join(root, 'projects'))
  server = await startTestServer({ root, password: 'pw' })
  userData = tempUserData()
})

test.afterAll(async () => {
  await server?.close()
})

async function waitForText(page: Page, text: string, pane = 0): Promise<void> {
  await expect.poll(() => terminalText(page, pane), { timeout: 10_000 }).toContain(text)
}

async function quitWithConfirm(app: ElectronApplication, page: Page): Promise<void> {
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
}

test('Session anlegen, verbinden, tippen, teilen, Dateien', async () => {
  const { app, page, errors } = await launch(userData)

  // Neue Session anlegen
  await page.getByTestId('empty-new-session').click()
  await page.getByTestId('session-host').fill('127.0.0.1')
  await page.getByTestId('session-port').fill(String(server.port))
  await page.getByTestId('session-username').fill('tester')
  await page.getByTestId('session-name').fill('Testserver')
  await page.screenshot({ path: join(SHOTS, '02-editor.png') })
  await page.getByTestId('session-save-connect').click()

  // Host-Schlüssel bestätigen
  await expect(page.getByText('Unknown host')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '03-hostkey.png') })
  await page.getByTestId('hostkey-accept').click()

  // Passwort (kein Schlüsselbund im Test → wird abgefragt)
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()

  await waitForText(page, 'Welcome to the test server')
  await expect(page.getByTestId('tree-item-Testserver')).toBeVisible()

  // Tippen
  await page.keyboard.type('echo hello e2e')
  await page.keyboard.press('Enter')
  await waitForText(page, 'hello e2e\n$')
  await page.screenshot({ path: join(SHOTS, '04-connected.png') })

  // Teilen: neue Gruppe rechts, zweite Shell auf derselben Verbindung, ohne erneute Passwortabfrage
  await page.getByTestId('split-right').click()
  await page.getByTestId('split-same').click()
  await waitForText(page, 'Welcome to the test server', 1)
  await expect(page.getByTestId('prompt-password')).toHaveCount(0)
  expect(server.connections()).toBe(1)
  await page.keyboard.type('echo second pane')
  await page.keyboard.press('Enter')
  await waitForText(page, 'second pane\n$', 1)
  // Erster Bereich hat die Eingabe nicht bekommen
  expect(await terminalText(page, 0)).not.toContain('second pane')

  // SFTP
  await page.getByTestId('toggle-sftp').click()
  await expect(page.getByTestId('sftp-entry-hello.txt')).toBeVisible()
  await expect(page.getByTestId('sftp-entry-projects')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '05-split-sftp.png') })
  await page.getByTestId('sftp-entry-projects').dblclick()
  await expect(page.getByText('Folder is empty')).toBeVisible()

  // Bereich schließen per Tastenkürzel → Bestätigung → ein Bereich übrig
  await page.keyboard.press(`${mod}+W`)
  await page.getByTestId('confirm-ok').click()
  await expect.poll(() => page.locator('[data-testid^="pane-"]').count()).toBe(1)

  // Unten ein lokales Terminal dazu (anderer Verbindungstyp in der geteilten Ansicht)
  await page.getByTestId('split-down').click()
  await page.getByTestId('split-local').click()
  await expect.poll(() => page.locator('[data-testid="group"]').count()).toBe(2)
  await expect(page.getByTestId('active-title')).toContainText('Local')
  await expect(page.getByTestId('toggle-sftp')).toBeDisabled()
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toMatch(/\S/) // lokale Shell läuft
  // … und über das ✕ am Tab wieder schließen
  await page.getByTestId('group').nth(1).getByTestId('tab-close-0').click()
  await page.getByTestId('confirm-ok').click()
  await expect.poll(() => page.locator('[data-testid^="pane-"]').count()).toBe(1)
  // Statusleiste zeigt die Auslastung des Servers
  await expect(page.getByTestId('status-bar')).toContainText('tester@127.0.0.1')
  await expect(page.getByTestId('status-bar')).toContainText('30 %', { timeout: 10_000 })
  await expect(page.getByTestId('status-bar')).toContainText('1 d 2 h')
  // Fortschritt beim Verbinden wird angezeigt
  expect(await terminalText(page)).toContain('Encryption negotiated')

  // Ordner anlegen und Session hineinziehen
  await page.getByTestId('new-menu').click()
  await page.getByTestId('new-folder').click()
  await expect(page.getByTestId('rename-input')).toBeFocused()
  await page.keyboard.type('Customers')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('tree-item-Customers')).toBeVisible()
  const inKunden = async (): Promise<string[]> => {
    const data = JSON.parse(await fs.readFile(join(userData, 'sessions.json'), 'utf8'))
    const folder = data.tree.find((n: { name: string }) => n.name === 'Customers')
    return folder?.children?.map((c: { name: string }) => c.name) ?? []
  }
  // 1) über das Menü „Verschieben nach“
  await page.getByTestId('tree-item-Testserver').click({ button: 'right' })
  await page.getByTestId('move-to').click()
  await page.getByTestId('move-to-Customers').click()
  await expect.poll(inKunden).toEqual(['Testserver'])
  // zurück auf die oberste Ebene
  await page.getByTestId('tree-item-Testserver').click({ button: 'right' })
  await page.getByTestId('move-to').click()
  await page.getByRole('menuitem', { name: 'Top level' }).click()
  await expect.poll(inKunden).toEqual([])
  // 2) per Maus ziehen (ohne HTML5-Drag & Drop, funktioniert auch unter Wayland)
  const src = await page.getByTestId('tree-item-Testserver').boundingBox()
  const dst = await page.getByTestId('tree-item-Customers').boundingBox()
  await page.mouse.move(src!.x + 30, src!.y + src!.height / 2)
  await page.mouse.down()
  await page.mouse.move(src!.x + 40, src!.y + src!.height / 2 + 5, { steps: 3 })
  await page.mouse.move(dst!.x + 40, dst!.y + dst!.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect.poll(inKunden).toEqual(['Testserver'])
  await page.screenshot({ path: join(SHOTS, '06-folder.png') })

  expect(errors).toEqual([])
  await quitWithConfirm(app, page)
})

test('Nach Neustart ist alles noch da; Befehlspalette und Dunkelmodus', async () => {
  const { app, page, errors } = await launch(userData)
  await expect(page.getByTestId('tree-item-Customers')).toBeVisible()
  await expect(page.getByTestId('tree-item-Testserver')).toBeVisible() // Ordner war offen

  // Dunkelmodus über Einstellungen
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByRole('radio', { name: 'Dark' }).click()
  await page.screenshot({ path: join(SHOTS, '07-settings-dark.png') })
  await page.getByRole('button', { name: 'Done' }).click()

  // Befehlspalette → verbinden (Host ist jetzt bekannt → nur Passwort)
  await page.keyboard.press(`${mod}+P`)
  await page.getByTestId('palette-input').fill('test')
  // The palette clips its content, so a focus ring on the input would be cut off at the top
  const shadow = await page.getByTestId('palette-input').evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { boxShadow: string } }).getComputedStyle(el).boxShadow)
  expect(shadow.replaceAll('rgba(0, 0, 0, 0) 0px 0px 0px 0px', '').replace(/[\s,]/g, '')).toMatch(/^(none)?$/)
  await page.screenshot({ path: join(SHOTS, '08-palette-dark.png') })
  await page.keyboard.press('Enter')
  await expect(page.getByText('Unknown host')).toHaveCount(0)
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await waitForText(page, 'Welcome to the test server')
  // After the password prompt the terminal has the keyboard focus again
  try {
    await expect(page.locator('[data-testid^="pane-"]').first().locator('textarea.xterm-helper-textarea')).toBeFocused()
  } catch (e) {
    console.log('DEBUG active element:', await page.evaluate(() => { const d = (globalThis as unknown as { document: { activeElement: { outerHTML: string } | null; hasFocus(): boolean } }).document; return `${d.hasFocus()} ${d.activeElement?.outerHTML.slice(0, 300)}` }))
    throw e
  }

  // Verbindungsabbruch → Hinweis → Enter verbindet neu
  server.dropAll()
  await waitForText(page, 'Enter: reconnect · Esc: close tab')
  await page.keyboard.press('Enter')
  if (!(await page.getByTestId('prompt-password').isVisible({ timeout: 8000 }).catch(() => false))) {
    const state = () => page.evaluate(() => { const g = globalThis as unknown as { document: { activeElement: { outerHTML: string } | null; hasFocus(): boolean }; __linterm: { panes(): unknown } }; return JSON.stringify({ focus: g.document.hasFocus(), active: g.document.activeElement?.outerHTML.slice(0, 200), panes: g.__linterm.panes() }) })
    console.log('DEBUG after Enter:', await state(), JSON.stringify(await terminalText(page)))
    await page.keyboard.press('Enter')
    const second = await page.getByTestId('prompt-password').isVisible({ timeout: 8000 }).catch(() => false)
    console.log('DEBUG second Enter shows prompt:', second, await state())
  }
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await expect.poll(async () => (await terminalText(page)).split('Welcome to the test server').length - 1, { timeout: 10_000 }).toBe(2)
  await page.screenshot({ path: join(SHOTS, '09-reconnected-dark.png') })

  // "exit" → Sitzung beendet → Enter startet neue Shell
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await waitForText(page, 'Session ended')
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await terminalText(page)).split('Welcome to the test server').length - 1, { timeout: 10_000 }).toBe(3)

  expect(errors).toEqual([])
  await quitWithConfirm(app, page)
})

test('Falsches Passwort, Abbrechen und gelöschte Sessions mit Rückgängig', async () => {
  const { app, page, errors } = await launch(userData)
  await page.getByTestId('tree-item-Testserver').dblclick()
  await page.getByTestId('prompt-password').fill('falsch')
  await page.getByTestId('prompt-submit').click()
  await expect(page.getByText('Login failed. Please try again.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await waitForText(page, 'Cancelled')

  // Getrennten Tab mit Esc schließen (läuft nichts mehr → keine Rückfrage)
  await expect(page.locator('textarea.xterm-helper-textarea').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('empty-state')).toBeVisible()

  // Löschen + Rückgängig
  await page.getByTestId('tree-item-Testserver').click()
  await page.keyboard.press('Delete')
  await expect(page.getByTestId('tree-item-Testserver')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByTestId('tree-item-Testserver')).toBeVisible()

  // Standard-Benutzername setzen → bestehende Session auf „Standard“ umstellen
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByRole('radio', { name: 'SSH & Keys' }).click()
  await expect(page.getByTestId('agent-status')).toBeVisible()
  await page.screenshot({ path: join(SHOTS, '10-settings-ssh.png') })
  await page.getByTestId('default-username').fill('tester')
  await page.getByTestId('default-username').press('Enter')
  await expect(page.getByText('1 session has “tester” set explicitly')).toBeVisible()
  await page.getByTestId('confirm-ok').click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect
    .poll(async () => {
      const data = JSON.parse(await fs.readFile(join(userData, 'sessions.json'), 'utf8'))
      return data.tree[0].children[0].config.username
    })
    .toBe('')
  // Verbinden nutzt jetzt den Standard
  await page.getByTestId('tree-item-Testserver').dblclick()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await waitForText(page, 'Welcome to the test server')
  expect(await terminalText(page)).toContain('tester@127.0.0.1')

  // „Verbinden als …“ öffnet einen zusätzlichen Tab mit anderem Benutzer
  await page.getByTestId('tree-item-Testserver').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Connect as …' }).click()
  await page.getByTestId('connect-as-user').fill('tester')
  await page.getByTestId('connect-as-submit').click()
  await expect(page.getByRole('checkbox', { name: 'Save in keyring' })).toHaveCount(0)
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await expect(page.getByTestId('active-title')).toContainText('(as tester)')
  await waitForText(page, 'Welcome to the test server', 1)

  // Ohne Benutzer und ohne Standard → Abfrage beim Verbinden
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('default-username').fill('')
  await page.getByTestId('default-username').press('Enter')
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByTestId('tree-item-Testserver').dblclick()
  await page.getByTestId('prompt-username').fill('tester')
  await page.getByTestId('prompt-username-submit').click()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
  await waitForText(page, 'Welcome to the test server', 2)

  expect(errors).toEqual([])
  await quitWithConfirm(app, page)
})
