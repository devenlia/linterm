import { mkdtempSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'

export { expect }

/** Apps started by the current test that are still running. */
const running = new Set<ElectronApplication>()

/**
 * Playwright's `test` with one addition: an app that a test leaves open (for example after a failed
 * step) is ended after the test. Closing it normally would show the quit confirmation for open
 * terminals and block the teardown of the worker, which fails the run even when a retry passes.
 */
export const test = base.extend<{ endApps: void }>({
  endApps: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires an object pattern as the first fixture argument
    async ({}, use) => {
      await use()
      // SIGKILL: Electron answers SIGTERM with a normal quit, which shows the confirmation again
      for (const app of running) app.process().kill('SIGKILL')
      running.clear()
    },
    { auto: true }
  ]
})

export const SHOTS = process.env.LINTERM_SHOTS ?? join(tmpdir(), 'linterm-shots')

/**
 * Empty user data folder. The question about update checks at the first start is answered with "off"
 * so it does not get in the way of other tests; pass `{}` to start like a real first launch.
 */
export function tempUserData(settings: Record<string, unknown> = { updateCheck: 'off' }): string {
  const dir = mkdtempSync(join(tmpdir(), 'linterm-e2e-'))
  if (Object.keys(settings).length > 0) writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings))
  return dir
}

export async function launch(userData: string, extraEnv: Record<string, string> = {}, extraArgs: string[] = []): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  // VS Code setzt ELECTRON_RUN_AS_NODE – damit würde Electron als reines Node starten.
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  // LINTERM_E2E_EXE: test the packaged app instead of the build folder. Package it with LINTERM_NO_FUSES=1:
  // the fuses of release builds turn off the inspector that Playwright needs (see scripts/fuses.cjs)
  const exe = process.env.LINTERM_E2E_EXE
  const app = await electron.launch({
    ...(exe ? { executablePath: exe } : {}),
    // Unsichtbar testen (kein Fenster auf dem Bildschirm, keine Störung durch echte Eingaben).
    // LINTERM_E2E_VISIBLE=1 zeigt die Fenster wieder an.
    args: [
      ...(exe ? [] : ['out/main/index.js']),
      '--password-store=basic',
      // Feste Sprache (Englisch), unabhängig vom System
      '--lang=en-US',
      ...(process.env.LINTERM_E2E_VISIBLE ? [] : ['--ozone-platform=headless', '--ozone-override-screen-size=1600,1000']),
      ...extraArgs
    ],
    // Unter Linux bestimmt die Umgebung die Sprache (--lang wirkt dort nicht)
    env: { ...env, LANGUAGE: 'en_US:en', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', LINTERM_USER_DATA: userData, LINTERM_E2E: '1', ...extraEnv }
  })
  if (process.env.LINTERM_DEBUG_LOG) {
    const { appendFileSync } = await import('node:fs')
    app.process().stdout?.on('data', (d) => appendFileSync(process.env.LINTERM_DEBUG_LOG!, String(d)))
  }
  running.add(app)
  app.on('close', () => running.delete(app))
  const page = await app.firstWindow()
  // On Windows and macOS the window is real and may not get the system focus: macOS does not activate an app
  // started from a background process, and Windows may keep the focus on the window of the previous test.
  // Keyboard input then does not reach the app. Activate the app and emulate a focused page, as the headless
  // Linux runs have it, so that tests behave the same on every system.
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    electronApp.focus({ steal: true })
    BrowserWindow.getAllWindows()[0]?.focus()
  })
  const cdp = await app.context().newCDPSession(page)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.waitForLoadState('domcontentloaded')
  return { app, page, errors }
}

export async function terminalText(page: Page, index = 0): Promise<string> {
  return page.evaluate((i) => {
    const lt = (globalThis as unknown as { __linterm: { panes(): { paneId: string }[]; text(id: string): string } }).__linterm
    const pane = lt.panes()[i]
    return pane ? lt.text(pane.paneId) : ''
  }, index)
}

/**
 * Reads a JSON file of the app, or returns `undefined` while the app has not written it yet.
 * For use in `expect.poll`: an error thrown in the callback ends the poll at once instead of
 * retrying, and on slower systems (Windows runners) the first poll often comes before the write.
 */
export async function readJsonFile<T = unknown>(path: string): Promise<T | undefined> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
  return JSON.parse(text) as T
}

/**
 * Waits until the terminal of a pane has the keyboard focus. The app focuses the terminal a moment
 * after a connection is ready and dialogs or menus close; keys pressed before that are lost, which
 * happens regularly on the slower Windows runners.
 */
export async function expectTerminalFocus(page: Page, pane = 0): Promise<void> {
  await expect(page.locator('[data-testid^="pane-"]').nth(pane).locator('textarea.xterm-helper-textarea')).toBeFocused()
}

/**
 * Quits the app like a user closing the window, and confirms the question about open terminals
 * if it comes. `app.close()` would wait forever for that question when a session is still connected.
 */
export async function quitApp(app: ElectronApplication, page: Page): Promise<void> {
  const closed = app.waitForEvent('close')
  await page.evaluate(() => (globalThis as unknown as { close(): void }).close())
  const ok = page.getByTestId('confirm-ok')
  // No question when no terminal is open: then the window just closes
  const asked = await Promise.race([ok.waitFor({ timeout: 5000 }).then(() => true, () => false), closed.then(() => false)])
  // The window can be gone before the click is reported as done
  if (asked) await ok.click().catch((err: unknown) => { if (!page.isClosed()) throw err })
  await closed
}
