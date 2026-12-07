import { chmodSync, mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { hasGnuFind } from '../support/platform'
import { startTestServer } from '../support/testServer'
import { expect, launch, SHOTS, tempUserData, terminalText, test } from './helpers'

/** Text of the newest terminal pane (the editor tab opened last) */
async function activeText(page: Page): Promise<string> {
  const count = await page.evaluate(() => (globalThis as unknown as { __linterm: { panes(): unknown[] } }).__linterm.panes().length)
  return terminalText(page, count - 1)
}

test('file browser: open files in the terminal editor in a tab that closes with the editor', async () => {
  // The emulated host runs commands with sh, and its sudo file browser needs GNU find (not on Windows or macOS)
  test.skip(!hasGnuFind, 'needs a POSIX shell with GNU find to emulate the remote host')
  const root = mkdtempSync(join(tmpdir(), 'linterm-editor-'))
  await fs.writeFile(join(root, "it's a file.conf"), 'listen 80')
  const prot = join(root, 'protected')
  await fs.mkdir(prot)
  await fs.writeFile(join(prot, 'root.conf'), 'root-only')
  // Fake editor: shows its argument and the content, then waits for one key: q = save and quit, x = fail
  const bin = mkdtempSync(join(tmpdir(), 'linterm-editor-bin-'))
  const editor = join(bin, 'fake-editor')
  await fs.writeFile(
    editor,
    [
      '#!/bin/sh',
      'printf "FAKE-EDITOR [%s] sudo=%s\\r\\n" "$1" "${FAKE_SUDO_ACTIVE:-0}"',
      'cat -- "$1"; printf "\\r\\n"',
      'c=$(dd bs=1 count=1 2>/dev/null)',
      '[ "$c" = q ] && exit 0',
      'exit 3',
      ''
    ].join('\n')
  )
  chmodSync(editor, 0o755)
  const server = await startTestServer({ root, password: 'pw', realPaths: true, protectedPaths: [prot], sudoPassword: 'sudo-pw', realExec: {} })
  const ud = tempUserData({ updateCheck: 'off', sudoWarning: false })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [{ id: 's1', kind: 'session', name: 'Server', config: { host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30 } }]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Server').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')

    // Settings: double-click opens the terminal editor (default), with a custom command
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-files').click()
    await expect(page.getByTestId('sftp-file-action')).toHaveValue('editor')
    await expect(page.getByTestId('terminal-editor')).toHaveValue('nano')
    await page.getByTestId('terminal-editor').selectOption({ label: 'Custom command' })
    await page.getByTestId('terminal-editor-custom').fill(editor)
    await page.getByTestId('terminal-editor-custom').press('Enter')
    await page.screenshot({ path: join(SHOTS, 'terminal-editor-settings.png') })
    await page.getByRole('button', { name: 'Done' }).click()
    await expect.poll(async () => JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8')).terminalEditor).toBe(editor)

    await page.getByTestId('toggle-sftp').click()
    const file = page.getByTestId("sftp-entry-it's a file.conf")
    await expect(file).toBeVisible()

    // Double-click: new tab named after the file, the editor gets the exact path
    await file.dblclick()
    await expect(page.getByTestId('tab-1')).toHaveAttribute('data-title', "it's a file.conf (Server)")
    await expect(page.getByTestId('tab-1')).toHaveAttribute('title', `it's a file.conf (Server)\n${join(root, "it's a file.conf")}`)
    await expect(page.getByTestId('editor-tab-icon')).toBeVisible()
    await expect.poll(() => activeText(page), { timeout: 10_000 }).toContain(`FAKE-EDITOR [${join(root, "it's a file.conf")}]`)
    await expect.poll(() => activeText(page)).toContain('listen 80')
    await page.screenshot({ path: join(SHOTS, 'terminal-editor-tab.png') })

    // Quitting the editor closes the tab; the shell tab stays
    await page.keyboard.type('q')
    await expect(page.getByTestId('tab-1')).toHaveCount(0)
    await expect(page.getByTestId('tab-0')).toBeVisible()

    // An editor that fails keeps the tab open with the exit code; Esc closes it
    await file.click({ button: 'right' })
    await page.getByTestId('sftp-open-editor').click()
    await expect.poll(() => activeText(page), { timeout: 10_000 }).toContain('FAKE-EDITOR')
    await page.keyboard.type('x')
    await expect.poll(() => activeText(page)).toContain('The editor exited with code 3.')
    await expect(page.getByTestId('tab-1')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tab-1')).toHaveCount(0)

    // sudo mode: the editor runs through sudo, the password is answered without showing it
    await page.getByTestId('sftp-entry-protected').dblclick()
    await page.getByTestId('sudo-password').fill('sudo-pw')
    await page.getByTestId('sudo-submit').click()
    await expect(page.getByTestId('sudo-badge')).toBeVisible()
    await page.getByTestId('sftp-entry-root.conf').dblclick()
    await expect.poll(() => activeText(page), { timeout: 10_000 }).toContain('root-only')
    const text = await activeText(page)
    // Running as root (e.g. in a container), the editor starts without sudo
    if (process.getuid?.() !== 0) expect(text).toContain('sudo=1')
    expect(text).not.toContain('sudo-pw')
    expect(text).not.toContain('linterm-sudo')
    await page.keyboard.type('q')
    await expect(page.getByTestId('tab-1')).toHaveCount(0)

    // Download stays available as the double-click action
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-files').click()
    await page.getByTestId('sftp-file-action').selectOption('download')
    await page.getByRole('button', { name: 'Done' }).click()
    await expect.poll(async () => JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8')).sftpFileAction).toBe('download')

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
