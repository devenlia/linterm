import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { onPath } from '../support/platform'
import { expect, launch, quitApp, SHOTS, tempUserData, terminalText, test } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'
const settingsMod = process.platform === 'darwin' ? 'Meta' : 'Control'
const undo = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
const redo = process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y'
/** F11 on Windows and Linux, Control+Command+F on macOS */
const fullScreenKey = process.platform === 'darwin' ? 'Control+Meta+F' : 'F11'

const windowFullScreen = (app: ElectronApplication): Promise<boolean> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())

/**
 * Whether the window can go into full screen here. The headless runs on Linux have no window
 * system that supports it; there the app only hides its controls, which the tests still check.
 */
async function canFullScreen(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!
    const entered = new Promise<boolean>((resolve) => {
      w.once('enter-full-screen', () => resolve(true))
      setTimeout(() => resolve(w.isFullScreen()), 3000)
    })
    w.setFullScreen(true)
    if (!(await entered)) return false
    const left = new Promise<void>((resolve) => {
      w.once('leave-full-screen', () => resolve())
      setTimeout(resolve, 3000)
    })
    w.setFullScreen(false)
    await left
    return true
  })
}

/** Expects the window state where the window system supports full screen */
async function expectWindowFullScreen(app: ElectronApplication, supported: boolean, on: boolean): Promise<void> {
  if (supported) await expect.poll(() => windowFullScreen(app), { timeout: 10_000 }).toBe(on)
}

/** Waits for the prompt of the shell in a pane ($, %, # or >), so that input typed while it starts is not lost. */
async function waitForPrompt(page: Page, pane = 0): Promise<void> {
  await expect.poll(async () => (await terminalText(page, pane)).trimEnd(), { timeout: 10_000 }).toMatch(/[$%#>]$/)
}

/** Toolbar and status bar (the status bar only exists while a session is open) */
async function expectAppControls(page: Page, visible: boolean, statusBar = true): Promise<void> {
  for (const id of statusBar ? ['quick-connect', 'status-bar'] : ['quick-connect']) {
    if (visible) await expect(page.getByTestId(id)).toBeVisible()
    else await expect(page.getByTestId(id)).toBeHidden()
  }
}

test('Full screen: sessions fill the screen, the shortcut and the bar end it', async () => {
  const { app, page, errors } = await launch(tempUserData({ updateCheck: 'off', confirmCloseConnected: false }))
  try {
    const full = await canFullScreen(app)
    await page.getByTestId('empty-local').click()
    await waitForPrompt(page)

    // Toolbar button: window in full screen, app controls and the tabs of a single group hidden
    await page.getByTestId('enter-fullscreen').click()
    await expectWindowFullScreen(app, full, true)
    await expectAppControls(page, false)
    await expect(page.getByTestId('tab-strip')).toHaveCount(0)
    await expect(page.getByTestId('fullscreen-hint')).toContainText(`Press ${process.platform === 'darwin' ? '⌃⌘F' : 'F11'} to exit full screen.`)
    await page.screenshot({ path: join(SHOTS, '40-fullscreen-terminal.png') })

    // The terminal keeps working; the bar hides after a moment
    await page.keyboard.type('echo VOLL-$((20+22))')
    await page.keyboard.press('Enter')
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('VOLL-42')
    await expect(page.getByTestId('fullscreen-bar')).toHaveAttribute('data-visible', 'false', { timeout: 5000 })

    // Escape belongs to the terminal and does not end full screen
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    await expectAppControls(page, false)
    await expectWindowFullScreen(app, full, true)

    // A split shows the tabs of each part again
    await page.keyboard.press(`${mod}+D`)
    await expect(page.getByTestId('group')).toHaveCount(2)
    await expect(page.getByTestId('tab-strip')).toHaveCount(2)
    await waitForPrompt(page, 1)

    // The shortcut ends full screen and restores everything
    await page.keyboard.press(fullScreenKey)
    await expectWindowFullScreen(app, full, false)
    await expectAppControls(page, true)
    await expect(page.getByTestId('fullscreen-bar')).toHaveCount(0)

    // The shortcut starts it too; the pointer at the top edge shows the bar, whose button ends it
    await page.keyboard.press(fullScreenKey)
    await expectWindowFullScreen(app, full, true)
    await expect(page.getByTestId('fullscreen-bar')).toHaveAttribute('data-visible', 'false', { timeout: 5000 })
    await page.mouse.move(400, 300)
    await page.mouse.move(400, 0)
    await expect(page.getByTestId('fullscreen-bar')).toHaveAttribute('data-visible', 'true')
    await page.getByTestId('fullscreen-exit').click()
    await expectWindowFullScreen(app, full, false)
    await expectAppControls(page, true)

    // Leaving full screen through the system (e.g. the window manager) ends the mode as well
    await page.keyboard.press(fullScreenKey)
    await expectWindowFullScreen(app, full, true)
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]!
      if (w.isFullScreen()) w.setFullScreen(false)
      else w.emit('leave-full-screen')
    })
    await expectAppControls(page, true)

    // Without sessions the shortcut does nothing, and closing the last session ends full screen
    await page.keyboard.press(fullScreenKey)
    await expectWindowFullScreen(app, full, true)
    await page.keyboard.press(`${mod}+W`)
    await expect(page.getByTestId('group')).toHaveCount(1)
    await expectAppControls(page, false)
    await page.keyboard.press(`${mod}+W`)
    await expect(page.getByTestId('empty-state')).toBeVisible()
    await expectWindowFullScreen(app, full, false)
    await expectAppControls(page, true, false)
    await page.keyboard.press(fullScreenKey)
    await page.waitForTimeout(300)
    await expectAppControls(page, true, false)
    expect(await windowFullScreen(app)).toBe(false)

    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Full screen: the action editor fills the window, Escape steps back', async () => {
  const ud = tempUserData()
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({
      version: 1,
      actions: [{ id: 'a1', name: 'Deploy', description: 'Deploys the app', script: 'echo "$TARGET"\n', files: [], params: [], sudo: true }]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('empty-local')).toBeVisible()
    await page.keyboard.press(`${settingsMod}+Comma`)
    await page.getByTestId('settings-nav-actions').click()
    await page.getByTestId('settings-manage-actions').click()
    await expect(page.getByTestId('action-title')).toHaveText('Deploy')
    const editor = page.locator('.cm-content')
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
    await page.keyboard.type('echo one')

    // Button: the editor fills the app window, list and parameter column are hidden
    await page.getByTestId('action-fullscreen').click()
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toBeVisible()
    await expect(page.getByTestId('action-fullscreen-title')).toHaveText('Deploy')
    await expect(page.getByTestId('action-fullscreen-header')).toContainText('Shell · Linux and Unix · with sudo')
    await expect(page.getByTestId('action-item')).toBeHidden()
    await expect(page.getByTestId('action-aside')).toBeHidden()
    await expect(page.getByTestId('action-save-state')).toHaveText('Saved', { timeout: 5000 })
    // The app window itself stays as it is
    expect(await windowFullScreen(app)).toBe(false)

    // Typing goes on where it was; the editor is the same, so undo still knows the text typed before
    // The editor undoes changes less than half a second apart in one step
    await page.waitForTimeout(600)
    await page.keyboard.type(' two $PORT')
    await expect(editor).toContainText('echo one two $PORT')

    // The parameters open as a panel over the editor
    await page.getByTestId('action-params-toggle').click()
    await expect(page.getByTestId('action-aside')).toBeVisible()
    await expect(page.getByTestId('action-params-toggle')).toContainText(/Parameters\s*\(2\)/)
    await page.screenshot({ path: join(SHOTS, '41-fullscreen-action-params.png') })

    // Escape: panel first, then full screen, then the dialog
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('action-aside')).toBeHidden()
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toHaveCount(0)
    await expect(page.getByTestId('action-item')).toBeVisible()
    await expect(page.getByTestId('action-aside')).toBeVisible()
    await expect(page.getByTestId('action-title')).toBeVisible()

    // Undo after leaving full screen removes the text typed in full screen, then the text typed before it
    await editor.click()
    await page.keyboard.press(undo)
    await expect(editor).not.toContainText('two $PORT')
    await expect(editor).toContainText('echo one')
    await page.keyboard.press(undo)
    await expect(editor).not.toContainText('echo one')
    await page.keyboard.press(redo)
    await expect(editor).toContainText('echo one')

    // The shortcut switches the editor to full screen and back, not the window
    await page.keyboard.press(fullScreenKey)
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toBeVisible()
    expect(await windowFullScreen(app)).toBe(false)
    await page.keyboard.press(fullScreenKey)
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toHaveCount(0)

    // Escape closes the autocompletion before anything else
    await page.keyboard.press(fullScreenKey)
    await editor.click()
    await page.keyboard.type('$TAR')
    await expect(page.locator('.cm-tooltip-autocomplete')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.cm-tooltip-autocomplete')).toHaveCount(0)
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('action-editor')).toHaveCount(0)

    // Full screen ends with the dialog: opened again, it starts in the normal view
    await page.keyboard.press(`${settingsMod}+Comma`)
    await page.getByTestId('settings-nav-actions').click()
    await page.getByTestId('settings-manage-actions').click()
    await expect(page.getByTestId('action-title')).toHaveText('Deploy')
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toHaveCount(0)

    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Full screen: Done in the action editor saves and closes the actions window', async () => {
  const ud = tempUserData()
  await fs.writeFile(
    join(ud, 'actions.json'),
    JSON.stringify({ version: 1, actions: [{ id: 'a1', name: 'Deploy', description: '', script: 'echo one\n', files: [], params: [], sudo: false }] })
  )
  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('empty-local')).toBeVisible()
    await page.keyboard.press(`${settingsMod}+Comma`)
    await page.getByTestId('settings-nav-actions').click()
    await page.getByTestId('settings-manage-actions').click()
    await page.getByTestId('action-fullscreen').click()
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toBeVisible()

    // The footer with Done stays visible in full screen, at the bottom right as in the normal view
    const done = page.getByTestId('actions-done')
    await expect(done).toBeVisible()
    const box = await done.boundingBox()
    const dialog = await page.locator('[role="dialog"][data-fill="true"]').boundingBox()
    if (!box || !dialog) throw new Error('Done button or dialog has no size')
    expect(box.x + box.width).toBeGreaterThan(dialog.x + dialog.width - 60)
    expect(box.y + box.height).toBeGreaterThan(dialog.y + dialog.height - 60)

    // Done saves a pending change right away and closes the window
    const editor = page.locator('.cm-content')
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
    await page.keyboard.type('echo two')
    await done.click()
    await expect(page.getByTestId('action-editor')).toHaveCount(0)
    await expect
      .poll(async () => JSON.parse(await fs.readFile(join(ud, 'actions.json'), 'utf8')).actions[0].script as string)
      .toContain('echo two')

    // Opened again, it starts in the normal view
    await page.keyboard.press(`${settingsMod}+Comma`)
    await page.getByTestId('settings-nav-actions').click()
    await page.getByTestId('settings-manage-actions').click()
    await expect(page.getByTestId('action-title')).toHaveText('Deploy')
    await expect(page.locator('[role="dialog"][data-fill="true"]')).toHaveCount(0)

    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('Full screen: a remote desktop keeps it while the system keys are captured and released', async () => {
  test.skip(!onPath('openssl'), 'needs openssl for the test certificate')
  const { key, cert } = selfSignedCert('fullscreen')
  const server = await startFakeRdp({ protocol: 2, key, cert })
  const ud = tempUserData()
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
          config: { protocol: 'rdp', host: '127.0.0.1', port: server.port, username: 'alice', auth: 'password', color: 'blue', keepaliveSec: 30, rdpResolution: 'dynamic' }
        }
      ]
    })
  )
  const { app, page } = await launch(ud)
  /** The keyboard lock is active while the document is in HTML fullscreen (see rdpKeyboard.ts) */
  const captured = (): Promise<boolean> => page.evaluate<boolean>('document.fullscreenElement === document.documentElement')
  try {
    const full = await canFullScreen(app)
    await page.getByTestId('tree-item-Windows').dblclick()
    await page.getByTestId('prompt-password').fill('secret')
    await page.getByTestId('prompt-submit').click()
    await page.getByTestId('hostkey-accept').click()
    await expect
      .poll(() => page.evaluate<boolean>(`!!document.querySelector('iron-remote-desktop')?.shadowRoot?.querySelector('canvas')`), { timeout: 15_000 })
      .toBe(true)

    await page.getByTestId('enter-fullscreen').click()
    await expectWindowFullScreen(app, full, true)
    await expectAppControls(page, false)

    // Focus in the remote desktop captures the system keys; releasing them keeps the window in full screen
    const focused = await page.evaluate<boolean>(`(() => {
      const canvas = document.querySelector('[data-testid="rdp-host"] iron-remote-desktop')?.shadowRoot?.querySelector('canvas')
      if (!canvas) return false
      canvas.closest('.screen-wrapper')?.classList.remove('hidden')
      canvas.focus()
      return canvas.getRootNode().activeElement === canvas
    })()`)
    expect(focused).toBe(true)
    await expect.poll(captured).toBe(true)
    await page.getByTestId('fullscreen-exit').focus()
    await expect.poll(captured).toBe(false)
    await expectWindowFullScreen(app, full, true)
    await expectAppControls(page, false)

    // The shortcut ends full screen even while the remote desktop has the focus
    await page.evaluate(`document.querySelector('[data-testid="rdp-host"] iron-remote-desktop')?.shadowRoot?.querySelector('canvas')?.focus()`)
    await expect.poll(captured).toBe(true)
    await page.keyboard.press(fullScreenKey)
    await expectWindowFullScreen(app, full, false)
    await expectAppControls(page, true)
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
