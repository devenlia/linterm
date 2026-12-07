import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { launch, SHOTS, tempUserData } from './helpers'

/** Replaces the native file dialogs of the main process, which cannot be operated in a test */
async function stubDialogs(app: ElectronApplication, files: { save?: string; open?: string[] }): Promise<void> {
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: !f.save, filePath: f.save ?? '' })) as unknown as typeof dialog.showSaveDialog
    dialog.showOpenDialog = (async () => ({ canceled: !f.open, filePaths: f.open ?? [] })) as unknown as typeof dialog.showOpenDialog
  }, files)
}

test('Export a folder and import it again together with a file of another program', async () => {
  const ud = tempUserData({ updateCheck: 'off', defaultUsername: 'alice' })
  const ssh = { protocol: 'ssh', port: 22, auth: 'password' }
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: ['f1'],
      tree: [
        {
          id: 'f1',
          kind: 'folder',
          name: 'Production',
          children: [
            { id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10', username: 'alice' } },
            { id: 's2', kind: 'session', name: 'db-01', config: { ...ssh, host: '192.0.2.11', username: 'demo', startCommand: 'uptime' } }
          ]
        }
      ]
    })
  )
  const exportPath = join(ud, 'Production.linterm-sessions.json')
  const mobaPath = join(ud, 'MobaXterm.mxtsessions')
  await fs.writeFile(
    mobaPath,
    [
      '[Bookmarks]',
      'SubRep=',
      'ImgNum=42',
      'jump=#109#0%198.51.100.5%22%demo%%-1%-1%%%%%0%0%0%%%-1%0%0%0%%1080%%0%0%1#MobaFont%10#0# #-1',
      'switch=#98#1%198.51.100.6%23%%%2%%%%%0%0%%1080%#MobaFont%10#0# #-1',
      ''
    ].join('\r\n')
  )

  const { app, page, errors } = await launch(ud)
  try {
    // Export the folder
    await stubDialogs(app, { save: exportPath })
    await page.getByTestId('tree-item-Production').click({ button: 'right' })
    await page.getByTestId('export-folder').click()
    await expect(page.getByText('Sessions exported')).toBeVisible()

    const exported = JSON.parse(await fs.readFile(exportPath, 'utf8')) as {
      format: string
      version: number
      tree: { name: string; children: { name: string; config: Record<string, unknown> }[] }[]
    }
    expect(exported.format).toBe('linterm-sessions')
    expect(exported.version).toBe(1)
    expect(exported.tree.map((f) => f.name)).toEqual(['Production'])
    // The default username of the exporting user is not passed on, other usernames are kept
    expect(exported.tree[0]!.children.map((s) => s.config.username)).toEqual(['', 'demo'])
    const raw = await fs.readFile(exportPath, 'utf8')
    expect(raw).not.toMatch(/password"\s*:\s*"|passphrase/i)

    // Import the export and a MobaXterm file at the top level
    await stubDialogs(app, { open: [exportPath, mobaPath] })
    await page.getByTestId('new-menu').click()
    await page.getByTestId('import-sessions').click()
    const dialog = page.getByTestId('import-dialog')
    await expect(dialog).toBeVisible()
    // Both exported sessions exist already (an empty username stands for the default username) and are skipped
    await expect(page.getByTestId('import-count-sessions')).toHaveText('1')
    await expect(page.getByTestId('import-count-skipped')).toHaveText('2')
    await expect(page.getByTestId('import-count-unsupported')).toHaveText('1')
    await page.screenshot({ path: join(SHOTS, 'session-import-dialog.png') })

    // Without skipping, the session with a start command is imported and the dialog warns about it
    await page.getByLabel('Skip sessions that already exist').uncheck()
    await expect(page.getByTestId('import-count-sessions')).toHaveText('3')
    await expect(page.getByTestId('import-start-commands')).toBeVisible()
    await page.getByLabel('Skip sessions that already exist').check()

    await page.getByTestId('import-submit').click()
    await expect(page.getByText('Sessions imported')).toBeVisible()
    await expect(page.getByTestId('tree-item-Imported sessions')).toBeVisible()

    await expect
      .poll(async () => {
        const saved = JSON.parse(await fs.readFile(join(ud, 'sessions.json'), 'utf8')) as {
          tree: { id: string; name: string; children?: { id: string; name: string; children?: { name: string }[] }[] }[]
        }
        return saved.tree.map((n) => [n.name, (n.children ?? []).map((c) => [c.name, (c.children ?? []).map((x) => x.name)])])
      })
      .toEqual([
        ['Production', [['web-01', []], ['db-01', []]]],
        // The folder "Production" of the export is left out because all its sessions were skipped
        ['Imported sessions', [['jump', []]]]
      ])

    // Undo removes the imported sessions again
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByTestId('tree-item-Imported sessions')).toHaveCount(0)

    // A file that is not an export is refused with a message
    const bad = join(ud, 'notes.txt')
    await fs.writeFile(bad, 'nothing to import')
    await stubDialogs(app, { open: [bad] })
    await page.getByTestId('new-menu').click()
    await page.getByTestId('import-sessions').click()
    await expect(page.getByText('notes.txt: The file format is not supported.')).toBeVisible()

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('Import hosts from the SSH configuration', async () => {
  const ud = tempUserData()
  const home = join(ud, 'home')
  await fs.mkdir(join(home, '.ssh'), { recursive: true })
  await fs.writeFile(join(home, '.ssh', 'config'), 'Host bastion\n  HostName 198.51.100.7\n  User demo\n\nHost *\n  ServerAliveInterval 30\n')
  const { app, page, errors } = await launch(ud, { HOME: home, USERPROFILE: home })
  try {
    await page.getByTestId('new-menu').click()
    await page.getByTestId('import-ssh-config').click()
    await expect(page.getByTestId('import-count-sessions')).toHaveText('1')
    await page.getByTestId('import-submit').click()
    await expect(page.getByTestId('tree-item-SSH configuration')).toBeVisible()
    await expect(page.getByTestId('tree-item-bastion')).toHaveAttribute('title', 'demo@198.51.100.7:22')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
