import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTestServer } from '../support/testServer'
import { expect, launch, quitApp, SHOTS, tempUserData, terminalText, test } from './helpers'

const ssh = { protocol: 'ssh', port: 22, auth: 'password', username: '' }

function sharedFile(tree: unknown[]): string {
  return JSON.stringify({ format: 'linterm-sessions', version: 1, tree }, null, 2)
}

type Node = { id: string; name: string; children?: Node[] }
const names = (nodes: Node[]): unknown[] => nodes.map((n) => (n.children ? [n.name, names(n.children)] : n.name))

test('Shared session file: shown next to the own sessions, edited without overwriting changes of others', async () => {
  const ud = tempUserData()
  const file = join(ud, 'team.linterm-sessions.json')
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', defaultUsername: 'alice', sharedSources: [{ id: 'team', path: file, name: 'Team' }] }))
  await fs.writeFile(
    file,
    sharedFile([
      { id: 'f1', kind: 'folder', name: 'Linux', children: [{ id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10' } }] },
      { id: 's2', kind: 'session', name: 'db-01', config: { ...ssh, host: '192.0.2.11' } }
    ])
  )
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({ version: 1, openFolders: [], tree: [{ id: 'p1', kind: 'session', name: 'my-host', config: { ...ssh, host: '198.51.100.1' } }] })
  )

  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('tree-item-Team')).toBeVisible()
    await page.getByTestId('tree-item-Team').getByRole('button').click()
    await page.getByTestId('tree-item-Linux').getByRole('button').click()
    await expect(page.getByTestId('tree-item-web-01')).toHaveAttribute('title', 'alice@192.0.2.10:22')
    await page.screenshot({ path: join(SHOTS, 'shared-tree.png') })

    // Someone else adds a session; "Refresh" shows it
    const current = JSON.parse(await fs.readFile(file, 'utf8')) as { tree: unknown[] }
    current.tree.push({ id: 's3', kind: 'session', name: 'backup', config: { ...ssh, host: '192.0.2.12' } })
    await fs.writeFile(file, sharedFile(current.tree))
    await page.getByTestId('tree-item-Team').click({ button: 'right' })
    await page.getByTestId('shared-refresh').click()
    await expect(page.getByTestId('tree-item-backup')).toBeVisible()

    // Rename in the shared file; the change is written to the file
    await page.getByTestId('tree-item-db-01').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    await page.getByTestId('rename-input').fill('db-primary')
    await page.getByTestId('rename-input').press('Enter')
    await expect
      .poll(async () => names((JSON.parse(await fs.readFile(file, 'utf8')) as { tree: Node[] }).tree))
      .toEqual([['Linux', ['web-01']], 'db-primary', 'backup'])

    // A new session in a shared folder
    await page.getByTestId('tree-item-Linux').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'New folder' }).click()
    await page.getByTestId('rename-input').fill('Web')
    await page.getByTestId('rename-input').press('Enter')
    await expect
      .poll(async () => names((JSON.parse(await fs.readFile(file, 'utf8')) as { tree: Node[] }).tree))
      .toEqual([['Linux', ['web-01', ['Web', []]]], 'db-primary', 'backup'])

    // Deleting asks first, because it affects everyone
    await page.getByTestId('tree-item-backup').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await expect(page.getByText('Delete from the shared file?')).toBeVisible()
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByTestId('tree-item-backup')).toHaveCount(0)

    // Copying into the own sessions leaves the shared file unchanged
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByTestId('move-to').click()
    await page.getByRole('menuitem', { name: 'Top level' }).click()
    await expect(page.getByText('“web-01” copied')).toBeVisible()
    await expect
      .poll(async () => {
        const own = JSON.parse(await fs.readFile(join(ud, 'sessions.json'), 'utf8')) as { tree: Node[] }
        return names(own.tree)
      })
      .toEqual(['my-host', 'web-01'])
    expect(names((JSON.parse(await fs.readFile(file, 'utf8')) as { tree: Node[] }).tree)).toEqual([['Linux', ['web-01', ['Web', []]]], 'db-primary'])

    // The file becomes unreachable: the last copy stays visible and is marked
    await fs.rename(file, `${file}.moved`)
    await page.getByTestId('tree-item-Team').click({ button: 'right' })
    await page.getByTestId('shared-refresh').click()
    await expect(page.getByTestId('shared-offline')).toBeVisible()
    await expect(page.getByTestId('tree-item-db-primary')).toBeVisible()

    // Settings show the file and its state
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-sharing').click()
    await expect(page.getByTestId('shared-source')).toBeVisible()
    await expect(page.getByTestId('shared-source-status')).toHaveText('Not reachable. The last copy that could be read is shown.')
    await page.screenshot({ path: join(SHOTS, 'shared-settings.png') })

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('Shared session file without write permission is read only', async () => {
  test.skip(process.getuid?.() === 0, 'root can write every file')
  const ud = tempUserData()
  const file = join(ud, 'team.json')
  await fs.writeFile(file, sharedFile([{ id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10' } }]))
  await fs.chmod(file, 0o444)
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', sharedSources: [{ id: 'team', path: file, name: '' }] }))
  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('shared-readonly')).toBeVisible()
    await page.getByTestId('tree-item-team').getByRole('button').click()
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Edit …' })).toHaveCount(0)
    await expect(page.getByTestId('move-to')).toHaveText(/Copy to/)
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('Shared session file: "Save and connect" uses the changed host', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'linterm-remote-'))
  const server = await startTestServer({ root, password: 'pw' })
  const ud = tempUserData()
  const file = join(ud, 'team.linterm-sessions.json')
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', sharedSources: [{ id: 'team', path: file, name: 'Team' }] }))
  // The old host is unreachable (documentation range), so connecting to it cannot succeed
  await fs.writeFile(
    file,
    sharedFile([{ id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10', port: server.port, username: 'tester' } }])
  )

  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Team').getByRole('button').click()
    await expect(page.getByTestId('tree-item-web-01')).toBeVisible()
    // Writing to the shared file is slow, as on a network drive
    await app.evaluate(async (_electron, path) => {
      const fsp = process.getBuiltinModule('node:fs').promises
      const open = fsp.open.bind(fsp)
      fsp.open = async (...args: Parameters<typeof open>) => {
        if (args[0] === path && args[1] === 'r+') await new Promise((r) => setTimeout(r, 1500))
        return open(...args)
      }
    }, file)
    await page.getByTestId('tree-item-web-01').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit …' }).click()
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-save-connect').click()

    // The connection goes to the new host, not to the one stored before the change
    await expect(page.getByText('Unknown host')).toBeVisible({ timeout: 10_000 })
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect(page.getByTestId('status-bar')).toContainText('tester@127.0.0.1', { timeout: 10_000 })
    expect(server.connections()).toBe(1)
    expect((JSON.parse(await fs.readFile(file, 'utf8')) as { tree: { config: { host: string } }[] }).tree[0]?.config.host).toBe('127.0.0.1')

    expect(errors).toEqual([])
  } finally {
    // The session is still connected, so quitting asks for confirmation
    await quitApp(app, page)
    await server.close()
  }
})

test('Shared session file: the start command runs only after the user allowed it', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'linterm-remote-'))
  const server = await startTestServer({ root, password: 'pw' })
  const ud = tempUserData()
  const file = join(ud, 'team.linterm-sessions.json')
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', sharedSources: [{ id: 'team', path: file, name: 'Team' }] }))
  await fs.writeFile(
    file,
    sharedFile([{ id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '127.0.0.1', port: server.port, username: 'tester', startCommand: 'echo started-by-team' } }])
  )

  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Team').getByRole('button').click()
    await page.getByTestId('tree-item-web-01').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()

    await expect(page.getByText('Run start command?')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByTestId('start-command-text')).toHaveText('echo started-by-team')
    await page.getByTestId('start-command-run').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toMatch(/^started-by-team\s*$/m)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})

test('Shared session file: start commands of a trusted file run without asking', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'linterm-remote-'))
  const server = await startTestServer({ root, password: 'pw' })
  const ud = tempUserData()
  const file = join(ud, 'team.linterm-sessions.json')
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', sharedSources: [{ id: 'team', path: file, name: 'Team' }] }))
  await fs.writeFile(
    file,
    sharedFile([{ id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '127.0.0.1', port: server.port, username: 'tester', startCommand: 'echo trusted-team' } }])
  )

  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('tree-item-Team')).toBeVisible()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-sharing').click()
    const trust = page.getByTestId('shared-source-trust').getByRole('switch')
    await expect(trust).toHaveAttribute('aria-checked', 'false')

    // Cancelling the confirmation keeps the file untrusted
    await trust.click()
    await expect(page.getByText('Trust this shared session file?')).toBeVisible()
    await page.getByTestId('confirm-cancel').click()
    await expect(trust).toHaveAttribute('aria-checked', 'false')

    await trust.click()
    await page.getByTestId('confirm-ok').click()
    await expect(trust).toHaveAttribute('aria-checked', 'true')
    await expect
      .poll(async () => (JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8')) as { sharedSources: { trusted?: boolean }[] }).sharedSources[0]?.trusted)
      .toBe(true)
    await page.screenshot({ path: join(SHOTS, 'shared-trust.png') })
    await page.getByRole('button', { name: 'Done' }).click()

    await page.getByTestId('tree-item-Team').getByRole('button').click()
    await page.getByTestId('tree-item-web-01').dblclick()
    await page.getByTestId('hostkey-accept').click()
    await page.getByTestId('prompt-password').fill('pw')
    await page.getByTestId('prompt-submit').click()
    await expect.poll(() => terminalText(page), { timeout: 10_000 }).toMatch(/^trusted-team\s*$/m)
    await expect(page.getByText('Run start command?')).toHaveCount(0)
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
    await server.close()
  }
})
