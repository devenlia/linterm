import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, launch, SHOTS, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'

/** Waits for the prompt of the shell in a pane ($, %, # or >), so that input typed while it starts is not lost. */
async function waitForPrompt(page: Page, pane = 0): Promise<void> {
  await expect.poll(async () => (await terminalText(page, pane)).trimEnd(), { timeout: 10_000 }).toMatch(/[$%#>]$/)
}

test('lokales Terminal: Befehle, Split, exit und neue Shell, Statusleiste', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', tabPosition: 'below' }))
  await page.getByTestId('empty-local').click()

  // Die Shell rechnet selbst → beweist, dass eine echte lokale Shell läuft
  await waitForPrompt(page)
  await page.keyboard.type('echo LOKAL-$((40+2))')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('LOKAL-42')

  // Statusleiste zeigt diesen Rechner
  await expect(page.getByTestId('status-bar')).toContainText('This computer')
  // Metrics of this computer come from /proc, so only Linux shows them; macOS and Windows say they are not available
  if (process.platform === 'linux') await expect(page.getByTestId('status-bar')).toContainText('%', { timeout: 10_000 })
  else await expect(page.getByTestId('status-bar')).toContainText('System metrics not available', { timeout: 10_000 })
  await expect(page.getByTestId('toggle-sftp')).toBeDisabled()

  // Teilen → neue Gruppe mit zweiter lokaler Shell
  await page.keyboard.press(`${mod}+D`)
  await waitForPrompt(page, 1)
  await page.keyboard.type('echo ZWEI-$((1+1))')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toContain('ZWEI-2')
  await page.screenshot({ path: join(SHOTS, '11-local.png') })

  // exit → Hinweis → Enter startet neue Shell
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toContain('Session ended')
  await page.keyboard.press('Enter')
  await waitForPrompt(page, 1)
  await page.keyboard.type('echo NEU-$((2+3))')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toContain('NEU-5')

  // Nochmal beenden → Esc schließt den Tab (die Gruppe verschwindet)
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toContain('Esc: close tab')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-testid="group"]')).toHaveCount(1)
  await page.keyboard.press(`${mod}+D`) // wieder zwei Gruppen für den Rest des Tests
  await expect(page.locator('[data-testid="group"]')).toHaveCount(2)

  // Weiteres lokales Terminal per Tastenkürzel → neuer Tab in der aktiven Gruppe
  await page.keyboard.press(`${mod}+L`)
  await expect(page.getByTestId('active-title')).toContainText('Local (3)')
  await expect(page.getByTestId('group').nth(1).getByRole('tab')).toHaveCount(2)

  // Eintrag „Lokales Terminal“ über dem Session-Baum: zählt offene lokale Terminals,
  // the "…" menu opens another one, a click switches to the local terminal
  await expect(page.getByTestId('sidebar-local-count')).toHaveText('3')
  await page.getByTestId('sidebar-local-menu').click()
  await page.getByTestId('local-menu-new').click()
  await expect(page.getByTestId('sidebar-local-count')).toHaveText('4')
  await expect(page.getByTestId('active-title')).toContainText('Local (4)')
  await page.screenshot({ path: join(SHOTS, '12-local-sidebar.png') })

  expect(errors).toEqual([])
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
})

test('Rechtsklick-Menü, mittlere Maustaste und umstellbares Rechtsklick-Verhalten', async () => {
  const { app, page, errors } = await launch(tempUserData())
  // Zwischenablage des Benutzers sichern und am Ende wiederherstellen
  const saved = await app.evaluate(async ({ clipboard }) => ({
    c: await clipboard.readText(),
    s: clipboard.selection ? await clipboard.selection.readText() : ''
  }))
  const setClip = (text: string, kind: 'clipboard' | 'selection' = 'clipboard'): Promise<void> =>
    app.evaluate(async ({ clipboard }, [t, k]) => {
      await (k === 'selection' && clipboard.selection ? clipboard.selection : clipboard).writeText(t)
    }, [text, kind] as const)
  const pane = page.locator('[data-testid^="pane-"]').first()
  // Enter erst drücken, wenn das Terminal den Fokus hat – nach Menüs und Dialogen kommt er einen Moment später zurück
  const enter = async (): Promise<void> => {
    await expect(pane.locator('textarea.xterm-helper-textarea')).toBeFocused()
    await page.keyboard.press('Enter')
  }
  let failed = true
  try {
    await page.getByTestId('empty-local').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toMatch(/\S/)
    const box = (await pane.boundingBox())!

    // 1) Standard: Rechtsklick öffnet das Kontextmenü → Einfügen
    await setClip('echo VIA-MENU-$((6*7))')
    await page.mouse.click(box.x + 200, box.y + 200, { button: 'right' })
    await expect(page.getByTestId('terminal-menu')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '12-terminal-menu.png') })
    await page.getByTestId('terminal-menu-paste').click()
    await expect.poll(() => terminalText(page)).toContain('echo VIA-MENU')
    await enter()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('VIA-MENU-42')

    // 2) Mittlere Maustaste fügt den zuletzt markierten Text ein (Linux: primäre Auswahl)
    await setClip('echo MITTE-$((5+5))', process.platform === 'linux' ? 'selection' : 'clipboard')
    await page.mouse.click(box.x + 200, box.y + 200, { button: 'middle' })
    await expect.poll(() => terminalText(page)).toContain('echo MITTE')
    await enter()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('MITTE-10')

    // 3) Switch: right click pastes directly
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-terminal').click()
    await page.getByRole('radio', { name: 'Paste' }).click()
    await page.getByRole('button', { name: 'Done' }).click()
    await setClip('echo RECHTS-$((1+2))')
    await page.mouse.click(box.x + 200, box.y + 200, { button: 'right' })
    await expect(page.getByTestId('terminal-menu')).toHaveCount(0)
    await expect.poll(() => terminalText(page)).toContain('echo RECHTS')
    await enter()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('RECHTS-3')

    // 4) Rückfrage beim Schließen von Tabs abschalten → Tab mit laufender Shell schließt sofort
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-general').click()
    await page.getByRole('switch', { name: /before closing tabs/ }).click()
    await page.getByRole('switch', { name: /before quitting/ }).click()
    await page.getByRole('button', { name: 'Done' }).click()
    await page.keyboard.press(`${mod}+L`)
    await expect(page.getByRole('tab')).toHaveCount(2)
    await expect.poll(() => terminalText(page, 1), { timeout: 10_000 }).toMatch(/\S/)
    await page.keyboard.press(`${mod}+W`)
    await expect(page.getByTestId('confirm-ok')).toHaveCount(0)
    await expect(page.getByRole('tab')).toHaveCount(1)

    expect(errors).toEqual([])
    failed = false
  } finally {
    await app.evaluate(async ({ clipboard }, s) => {
      await clipboard.writeText(s.c)
      if (clipboard.selection) await clipboard.selection.writeText(s.s)
    }, saved)
    // Bei einem Fehler die App hart beenden – sonst wartet Playwright eine Minute auf sie
    if (failed) app.process().kill()
  }
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
})

test('programs that use the mouse do not receive right and middle clicks', async () => {
  // Needs a POSIX shell with printf and cat -v in the local terminal
  test.skip(process.platform === 'win32', 'The local terminal runs PowerShell on Windows')
  const { app, page, errors } = await launch(tempUserData())
  const saved = await app.evaluate(async ({ clipboard }) => ({
    c: await clipboard.readText(),
    s: clipboard.selection ? await clipboard.selection.readText() : ''
  }))
  const pane = page.locator('[data-testid^="pane-"]').first()
  // The tty echoes every mouse report the program receives as ^[[M…
  const reports = async (): Promise<number> => (await terminalText(page)).split('^[[M').length - 1
  let failed = true
  try {
    await page.getByTestId('empty-local').click()
    await waitForPrompt(page)
    // Turn on mouse reporting like vim with mouse=a, then let cat show what arrives
    await page.keyboard.type("printf '\\033[?1000h'; echo MOUSE-$((1+1)); cat -v")
    await page.keyboard.press('Enter')
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('MOUSE-2')
    const box = (await pane.boundingBox())!
    const at = { x: box.x + 200, y: box.y + 200 }

    // Left click: the program gets press and release
    await page.mouse.click(at.x, at.y)
    await expect.poll(reports).toBe(2)

    // Right click opens LinTerm's menu and is not reported
    await page.mouse.click(at.x, at.y, { button: 'right' })
    await expect(page.getByTestId('terminal-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('terminal-menu')).toHaveCount(0)

    // Middle click pastes the selection (macOS, Windows: the clipboard) and is not reported
    await app.evaluate(async ({ clipboard }, linux) => {
      await (linux && clipboard.selection ? clipboard.selection : clipboard).writeText('MIDDLE-PASTE')
    }, process.platform === 'linux')
    await page.mouse.click(at.x, at.y, { button: 'middle' })
    await expect.poll(() => terminalText(page)).toContain('MIDDLE-PASTE')

    // Reports arrive in order, so the next left click shows that nothing else was reported
    await page.mouse.click(at.x, at.y)
    await expect.poll(reports).toBe(4)

    await page.keyboard.press('Control+C')
    await page.keyboard.type("printf '\\033[?1000l'")
    await page.keyboard.press('Enter')
    expect(errors).toEqual([])
    failed = false
  } finally {
    await app.evaluate(async ({ clipboard }, s) => {
      await clipboard.writeText(s.c)
      if (clipboard.selection) await clipboard.selection.writeText(s.s)
    }, saved)
    if (failed) app.process().kill()
  }
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
})

test('Tabs per Ziehen auf Gruppen verteilen , Tab-Darstellung umschaltbar', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', tabPosition: 'below' }))
  await page.getByTestId('empty-local').click()
  await page.keyboard.press(`${mod}+L`) // zweiter Tab in derselben Gruppe
  const groups = page.locator('[data-testid="group"]')
  await expect(groups).toHaveCount(1)
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'Local')

  const dragTab = async (tab: import('@playwright/test').Locator, toX: number, toY: number): Promise<void> => {
    // Tabs glide to a new place; take hold of them only when they have arrived
    await tab.evaluate((el) => Promise.all((el as unknown as { getAnimations(): { finished: Promise<unknown> }[] }).getAnimations().map((a) => a.finished)))
    const b = (await tab.boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2 + 10, b.y + b.height / 2 + 8, { steps: 3 })
    await page.mouse.move(toX, toY, { steps: 10 })
  }

  // 1) Umsortieren in der Leiste: zweiten Tab vor den ersten ziehen
  const first = (await page.getByTestId('tab-0').boundingBox())!
  await dragTab(page.getByTestId('tab-1'), first.x + 4, first.y + first.height / 2)
  await page.mouse.up()
  await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'Local (2)')

  // 2) An den rechten Rand ziehen → Vorschau „rechts“ → neue Gruppe
  const body = (await page.locator('[data-group-body]').first().boundingBox())!
  await dragTab(page.getByTestId('tab-0'), body.x + body.width - 20, body.y + body.height / 2)
  await expect(page.getByTestId('drop-preview')).toHaveAttribute('data-zone', 'right')
  await page.screenshot({ path: join(SHOTS, '13-drag-preview.png') })
  await page.mouse.up()
  await expect(groups).toHaveCount(2)

  // 3) Auf die Tab-Leiste der ersten Gruppe ziehen → zusammengeführt
  const strip = (await groups.nth(0).getByTestId('tab-strip').boundingBox())!
  await dragTab(groups.nth(1).getByTestId('tab-0'), strip.x + strip.width - 30, strip.y + strip.height / 2)
  await page.mouse.up()
  await expect(groups).toHaveCount(1)
  await expect(page.getByRole('tab')).toHaveCount(2)
  await page.screenshot({ path: join(SHOTS, '14-tabs.png') })

  // 4) Auf kompaktes Menü umstellen
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
  await page.getByTestId('settings-nav-appearance').click()
  await page.getByRole('radio', { name: 'Menu', exact: true }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByTestId('tab-menu')).toContainText('2/2')
  await page.getByTestId('tab-menu').click()
  await page.getByTestId('menu-tab-close-1').click()
  const ok = page.getByTestId('confirm-ok')
  if (await ok.isVisible({ timeout: 2000 }).catch(() => false)) await ok.click()
  await expect(page.getByTestId('tab-menu')).not.toContainText('/')
  await page.screenshot({ path: join(SHOTS, '15-menu.png') })

  expect(errors).toEqual([])
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  if (await ok.isVisible({ timeout: 3000 }).catch(() => false)) await ok.click()
  await closed
})
