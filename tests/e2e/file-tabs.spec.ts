import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { hasGnuFind } from '../support/platform'
import { startTestServer, type TestServerOptions } from '../support/testServer'
import { expect, expectTerminalFocus, launch, quitApp, readJsonFile, SHOTS, tempUserData, terminalText, test } from './helpers'

type Side = 'local' | 'remote'

async function setup(opts: { protocol?: 'ssh' | 'sftp'; config?: Record<string, unknown>; settings?: Record<string, unknown>; server?: Partial<TestServerOptions> } = {}) {
  const remote = mkdtempSync(join(tmpdir(), 'linterm-remote-'))
  const local = mkdtempSync(join(tmpdir(), 'linterm-local-'))
  await fs.mkdir(join(remote, 'www'))
  await fs.writeFile(join(remote, 'www', 'index.html'), 'remote index')
  await fs.writeFile(join(remote, 'www', 'big.log'), 'x'.repeat(5000))
  await fs.mkdir(join(local, 'site'))
  await fs.writeFile(join(local, 'site', 'page.html'), 'local page')
  await fs.writeFile(join(local, 'a.txt'), 'local a')
  await fs.writeFile(join(local, 'b.txt'), 'local b')
  const yesterday = new Date(Date.now() - 86_400_000)
  await fs.utimes(join(local, 'a.txt'), yesterday, yesterday)
  const server = await startTestServer({ root: remote, password: 'pw', ...opts.server })
  const ud = tempUserData({ updateCheck: 'off', ...opts.settings })
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        {
          id: 's1',
          kind: 'session',
          name: 'Web files',
          config: { protocol: opts.protocol ?? 'sftp', host: '127.0.0.1', port: server.port, username: 'tester', auth: 'password', color: 'none', keepaliveSec: 30, ...opts.config }
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  const close = async (): Promise<void> => {
    await quitApp(app, page)
    await server.close()
  }
  return { app, page, errors, close, ud, remote, local, server }
}

async function login(page: Page): Promise<void> {
  await page.getByTestId('hostkey-accept').click()
  await page.getByTestId('prompt-password').fill('pw')
  await page.getByTestId('prompt-submit').click()
}

const entry = (page: Page, side: Side, name: string): Locator => page.getByTestId(`${side}-entry-${name}`)
const transfer = (page: Page, name: string): Locator => page.getByTestId('transfer-queue').getByTestId(`transfer-${name}`)

/** Uses a button in the header of a pane. In a small window (the screens of the CI runners) it is in the menu "More actions". */
async function useTool(page: Page, side: Side, id: string): Promise<void> {
  const toolbar = page.getByTestId(`${side}-toolbar`)
  await expect(toolbar).toBeVisible()
  const button = toolbar.getByTestId(`${side}-tool-${id}`)
  if (await button.isVisible()) return button.click()
  await toolbar.getByTestId(`${side}-tool-more`).click()
  await page.getByTestId(`${side}-menu-${id}`).click()
}

async function goTo(page: Page, side: Side, path: string): Promise<void> {
  const pane = page.getByTestId(`${side}-pane`)
  await pane.getByTitle('Double-click to edit').dblclick({ position: { x: 2, y: 2 } })
  const input = pane.getByRole('textbox', { name: 'Folder path' })
  await input.fill(path)
  await input.press('Enter')
}

async function openTab(page: Page, local: string): Promise<void> {
  await page.getByTestId('tree-item-Web files').dblclick()
  await login(page)
  await expect(page.getByTestId('files-view')).toBeVisible()
  await expect(entry(page, 'remote', 'www')).toBeVisible()
  await goTo(page, 'local', local)
  await expect(entry(page, 'local', 'a.txt')).toBeVisible()
}

test('SFTP session: created in the editor, opens two panes without a terminal', async () => {
  const { page, errors, close, ud, local, server } = await setup()
  try {
    await page.getByTestId('new-menu').click()
    await page.getByTestId('new-session').click()
    await page.getByTestId('session-protocol').selectOption('sftp')
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-username').fill('tester')
    await page.getByTestId('session-name').fill('Uploads')
    await page.getByTestId('session-options-files-toggle').click()
    await expect(page.getByTestId('session-start-command')).toHaveCount(0)
    await page.getByTestId('session-start-dir').fill('~/www')
    await page.getByTestId('session-save-connect').click()
    await login(page)

    // The start directory is open, there is no terminal
    await expect(entry(page, 'remote', 'index.html')).toBeVisible()
    await expect(page.getByTestId('local-pane')).toBeVisible()
    expect(await page.locator('.xterm').count()).toBe(0)
    await expect(page.getByTestId('tab-type-files')).toBeVisible()
    await expect(page.getByTestId('session-type-sftp')).toHaveCount(2)
    type Saved = { tree: { name: string; config: { protocol: string } }[] }
    await expect.poll(async () => (await readJsonFile<Saved>(join(ud, 'sessions.json')))?.tree.find((n) => n.name === 'Uploads')?.config.protocol).toBe('sftp')

    // Sorting by a column, first the largest
    const names = (): Promise<(string | null)[]> => page.getByTestId('remote-list').locator('[role="option"][title*="."]').evaluateAll((rows) => rows.map((r) => r.getAttribute('title')))
    expect(await names()).toEqual(['big.log', 'index.html'])
    await page.getByTestId('remote-pane').getByRole('button', { name: 'Name', exact: true }).click()
    expect(await names()).toEqual(['index.html', 'big.log'])
    await page.getByTestId('remote-pane').getByRole('button', { name: 'Size' }).click()
    expect(await names()).toEqual(['big.log', 'index.html'])

    // The files of this computer can be hidden; the choice is kept
    await useTool(page, 'remote', 'local-pane')
    await expect(page.getByTestId('local-pane')).toHaveCount(0)
    await expect.poll(async () => (await readJsonFile<{ filesLocalPane?: boolean }>(join(ud, 'settings.json')))?.filesLocalPane).toBe(false)
    await useTool(page, 'remote', 'local-pane')
    await goTo(page, 'local', local)
    await expect(entry(page, 'local', 'a.txt')).toBeVisible()

    // Reconnecting keeps the folder
    server.dropAll()
    await expect(page.getByTestId('files-view')).toHaveCount(0)
    // The message about the lost connection takes over the keyboard, Enter connects again
    await expectTerminalFocus(page)
    await page.keyboard.press('Enter')
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect(entry(page, 'remote', 'index.html')).toBeVisible()
    await expect(entry(page, 'local', 'a.txt')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('File tab: copy with the keyboard and by dragging, with a question about existing files', async () => {
  const { page, errors, close, local, remote } = await setup()
  try {
    await openTab(page, local)

    // F5 copies to the other pane, Tab changes the pane
    await entry(page, 'local', 'a.txt').click()
    await page.keyboard.press('Shift+ArrowDown')
    await expect(page.getByTestId('local-summary')).toContainText('2 of 3 selected')
    await page.keyboard.press('F5')
    await expect(entry(page, 'remote', 'b.txt')).toBeVisible()
    await expect(transfer(page, 'a.txt')).toHaveAttribute('data-status', 'done')
    expect(await fs.readFile(join(remote, 'a.txt'), 'utf8')).toBe('local a')
    // The copy keeps the time of the original
    const seconds = async (path: string): Promise<number> => Math.floor((await fs.stat(path)).mtimeMs / 1000)
    expect(await seconds(join(remote, 'a.txt'))).toBe(await seconds(join(local, 'a.txt')))
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('remote-list')).toBeFocused()

    // Both exist now: keep one and add a number to the other
    await fs.writeFile(join(local, 'a.txt'), 'changed a')
    await fs.writeFile(join(local, 'b.txt'), 'changed b')
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('local-list')).toBeFocused()
    await page.keyboard.press('F5')
    await expect(page.getByTestId('conflict-dialog')).toBeVisible()
    await expect(page.getByText('“a.txt” already exists')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, 'files-conflict.png') })
    await page.getByTestId('conflict-overwrite').click()
    await expect(page.getByText('“b.txt” already exists')).toBeVisible()
    await page.getByTestId('conflict-rename').click()
    await expect(entry(page, 'remote', 'b (2).txt')).toBeVisible()
    expect(await fs.readFile(join(remote, 'a.txt'), 'utf8')).toBe('changed a')
    expect(await fs.readFile(join(remote, 'b.txt'), 'utf8')).toBe('local b')
    expect(await fs.readFile(join(remote, 'b (2).txt'), 'utf8')).toBe('changed b')

    // Skipping all copies nothing
    await page.keyboard.press('F5')
    await page.getByText('Apply to the other conflict').click()
    await page.getByTestId('conflict-skip').click()
    await expect(page.getByTestId('conflict-dialog')).toHaveCount(0)
    expect((await fs.readdir(remote)).sort()).toEqual(['a.txt', 'b (2).txt', 'b.txt', 'www'])

    // Dragging a folder onto a folder of the other pane
    const from = (await entry(page, 'local', 'site').boundingBox())!
    const to = (await entry(page, 'remote', 'www').boundingBox())!
    await page.mouse.move(from.x + 40, from.y + 10)
    await page.mouse.down()
    await page.mouse.move(from.x + 80, from.y + 20)
    await page.mouse.move(to.x + 40, to.y + 10, { steps: 4 })
    await expect(page.getByTestId('file-drag')).toHaveText('Copy site to “www”')
    await page.mouse.up()
    await expect(page.getByTestId('file-drag')).toHaveCount(0)
    await expect(transfer(page, 'site')).toHaveAttribute('data-status', 'done')
    expect(await fs.readFile(join(remote, 'www', 'site', 'page.html'), 'utf8')).toBe('local page')

    // Escape ends dragging without copying
    await page.mouse.move(to.x + 40, to.y + 10)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y + 200, { steps: 4 })
    await expect(page.getByTestId('file-drag')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(page.getByTestId('file-drag')).toHaveCount(0)
    expect(await fs.readdir(local)).not.toContain('www')

    // Downloading a folder
    await entry(page, 'remote', 'www').click()
    await page.keyboard.press('F5')
    await expect(entry(page, 'local', 'www')).toBeVisible()
    expect(await fs.readFile(join(local, 'www', 'index.html'), 'utf8')).toBe('remote index')

    await page.getByTestId('transfers-clear').click()
    await expect(page.getByTestId('transfer-queue')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('File tab: a paused and an interrupted transfer continue', async () => {
  const { page, errors, close, local, remote, server } = await setup()
  try {
    const big = await fs.open(join(local, 'image.iso'), 'w')
    await big.truncate(400 * 1024 * 1024)
    await big.close()
    await openTab(page, local)
    await entry(page, 'local', 'image.iso').click()
    await page.keyboard.press('F5')
    const row = transfer(page, 'image.iso')
    await expect(row).toContainText('/s')
    await row.getByRole('button', { name: 'Pause' }).click()
    await expect(row).toHaveAttribute('data-status', 'paused')
    // The incomplete file does not have the final name
    expect(await fs.readdir(remote)).not.toContain('image.iso')
    await row.getByRole('button', { name: 'Continue' }).click()
    await expect(row).toHaveAttribute('data-status', 'running')

    server.dropAll()
    await expect(page.getByTestId('files-view')).toHaveCount(0)
    // The message about the lost connection takes over the keyboard, Enter connects again
    await expectTerminalFocus(page)
    await page.keyboard.press('Enter')
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect(row).toContainText('The connection was closed.')
    await row.getByRole('button', { name: 'Try again' }).click()
    await expect(row).toHaveAttribute('data-status', 'done', { timeout: 40_000 })
    await expect(entry(page, 'remote', 'image.iso')).toBeVisible()
    expect((await fs.stat(join(remote, 'image.iso'))).size).toBe(400 * 1024 * 1024)
    expect((await fs.readdir(remote)).filter((n) => n.startsWith('.linterm-'))).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await close()
    await fs.rm(join(local, 'image.iso'), { force: true })
    await fs.rm(join(remote, 'image.iso'), { force: true })
  }
})

test('File tab: permissions, bookmarks and names', async () => {
  const { page, errors, close, local, remote, ud } = await setup()
  try {
    await openTab(page, local)

    await entry(page, 'remote', 'www').dblclick()
    await expect(entry(page, 'remote', 'index.html')).toBeVisible()
    await page.getByTestId('remote-bookmarks').click()
    await page.getByTestId('remote-bookmark-toggle').click()
    type Workspace = { bookmarks?: Record<string, string[]> }
    await expect.poll(async () => (await readJsonFile<Workspace>(join(ud, 'workspace.json')))?.bookmarks).toEqual({ s1: ['/www'] })

    if (process.platform !== 'win32') {
      await fs.chmod(join(remote, 'www', 'index.html'), 0o644)
      await page.getByTestId('remote-tool-refresh').click()
      await entry(page, 'remote', 'index.html').click({ button: 'right' })
      await page.getByTestId('remote-permissions').click()
      await expect(page.getByTestId('permissions-octal')).toHaveValue('644')
      await page.getByRole('checkbox', { name: 'Group: Write' }).click()
      await page.getByRole('checkbox', { name: 'Others: Read' }).click()
      await expect(page.getByTestId('permissions-octal')).toHaveValue('660')
      await page.screenshot({ path: join(SHOTS, 'files-permissions.png') })
      await page.getByTestId('permissions-apply').click()
      await expect.poll(async () => (await fs.stat(join(remote, 'www', 'index.html'))).mode & 0o777).toBe(0o660)
    }

    // Going up selects the folder that was open, also while the old folder is about to be read again
    await page.getByTestId('remote-list').focus()
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Control+r')
    await expect(entry(page, 'remote', 'www')).toHaveAttribute('aria-selected', 'true')
    await page.getByTestId('remote-bookmarks').click()
    await page.getByTestId('remote-bookmark-/www').click()
    await expect(entry(page, 'remote', 'index.html')).toBeVisible()
    await page.getByTestId('remote-bookmarks').click()
    await page.getByTestId('remote-bookmark-/www').getByRole('button', { name: 'Remove bookmark' }).click()
    await expect(page.getByTestId('remote-bookmark-/www')).toHaveCount(0)
    await expect.poll(async () => (await readJsonFile<Workspace>(join(ud, 'workspace.json')))?.bookmarks ?? {}).toEqual({})
    await page.keyboard.press('Escape')

    // Rename on both sides
    for (const [side, name, dir] of [
      ['local', 'a.txt', local],
      ['remote', 'index.html', join(remote, 'www')]
    ] as const) {
      await entry(page, side, name).click()
      await page.keyboard.press('F2')
      await page.getByTestId('text-input').fill('renamed.txt')
      await page.keyboard.press('Enter')
      await expect(entry(page, side, 'renamed.txt')).toBeVisible()
      expect(await fs.readdir(dir)).toContain('renamed.txt')
    }
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('File tab: compare folders, copy only what was selected in the preview', async () => {
  const { page, errors, close, local, remote } = await setup()
  try {
    await fs.writeFile(join(remote, 'old.txt'), 'only on the server')
    await openTab(page, local)
    await page.getByTestId('local-list').focus()
    await page.getByTestId('remote-tool-compare').click()
    await page.getByRole('radio', { name: 'Update the server' }).click()
    await expect(page.getByTestId('sync-row-a.txt')).toContainText('New')
    await expect(page.getByTestId('sync-row-old.txt')).toHaveCount(0)
    await expect(page.getByTestId('sync-summary')).toHaveText('Upload: 3')
    await page.getByTestId('sync-row-b.txt').getByRole('checkbox').uncheck()
    await page.getByText('Delete files on the server that do not exist on this computer').click()
    await expect(page.getByTestId('sync-row-old.txt')).toContainText('delete permanently')
    await page.getByTestId('sync-row-www/index.html').getByRole('checkbox').uncheck()
    await page.getByTestId('sync-row-www/big.log').getByRole('checkbox').uncheck()
    await expect(page.getByTestId('sync-summary')).toHaveText('Upload: 2 · Delete: 1')
    await page.screenshot({ path: join(SHOTS, 'files-compare.png') })
    expect(await fs.readdir(remote)).toContain('old.txt')
    await page.getByTestId('sync-start').click()
    await expect(entry(page, 'remote', 'old.txt')).toHaveCount(0)
    await expect(entry(page, 'remote', 'a.txt')).toBeVisible()
    expect((await fs.readdir(remote)).sort()).toEqual(['a.txt', 'site', 'www'])
    expect(await fs.readFile(join(remote, 'site', 'page.html'), 'utf8')).toBe('local page')
    expect((await fs.readdir(join(remote, 'www'))).sort()).toEqual(['big.log', 'index.html'])
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('File tab: a file opened in a local program is uploaded when it is saved', async () => {
  // Node.js stands in for the editor: it runs the file, which changes and saves itself
  const { page, errors, close, local, remote } = await setup({ settings: { localEditor: process.execPath } })
  try {
    await fs.writeFile(join(remote, 'edit.cjs'), "require('node:fs').appendFileSync(__filename, '// saved')")
    await openTab(page, local)
    await entry(page, 'remote', 'edit.cjs').dblclick()
    await expect(page.getByText('“edit.cjs” was saved on the server.')).toBeVisible({ timeout: 15_000 })
    expect(await fs.readFile(join(remote, 'edit.cjs'), 'utf8')).toContain('__filename')
    expect(await fs.readFile(join(remote, 'edit.cjs'), 'utf8')).toMatch(/\/\/ saved$/)
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('File tab: opened from an SSH session, sudo mode', async () => {
  test.skip(!hasGnuFind, 'needs a POSIX shell with GNU find to emulate the remote host')
  const root = await fs.realpath(mkdtempSync(join(tmpdir(), 'linterm-sudo-')))
  await fs.mkdir(join(root, 'protected'))
  await fs.writeFile(join(root, 'protected', 'secret.conf'), 'root only')
  const { page, errors, close } = await setup({
    protocol: 'ssh',
    settings: { sudoWarning: false },
    server: { root, realPaths: true, protectedPaths: [join(root, 'protected')], sudoPassword: 'sudo-pw' }
  })
  try {
    // Next to the terminal of the same session
    await page.getByTestId('tree-item-Web files').dblclick()
    await login(page)
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Welcome')
    await page.getByTestId('tree-item-Web files').click({ button: 'right' })
    // Uses the open connection, without another login
    await page.getByTestId('open-files').click()
    await expect(page.getByTestId('files-view')).toBeVisible()
    await expect(page.getByTestId('tab-type-files')).toHaveCount(1)

    await entry(page, 'remote', 'protected').dblclick()
    await page.getByTestId('sudo-password').fill('sudo-pw')
    await page.getByTestId('sudo-submit').click()
    await expect(entry(page, 'remote', 'secret.conf')).toBeVisible()
    await page.getByTestId('sudo-badge').click()
    await expect(page.getByTestId('sftp-denied')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})

test('File tab: shows only the server in narrow windows', async () => {
  const { app, page, errors, close, local } = await setup()
  try {
    await openTab(page, local)
    // Too narrow for two panes: only the server
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(760, 600))
    await expect(page.getByTestId('local-pane')).toHaveCount(0)
    await expect(page.getByTestId('remote-pane')).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1300, 800))
    await expect(page.getByTestId('local-pane')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await close()
  }
})
