import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, launch, quitApp, readJsonFile, SHOTS, tempUserData, test } from './helpers'

const ssh = { protocol: 'ssh', port: 22, auth: 'password', username: 'demo' }

test('session list: section "Private" and one section per shared session file once shared files are set up', async () => {
  const ud = tempUserData()
  const file = join(ud, 'team.linterm-sessions.json')
  const opsFile = join(ud, 'ops.linterm-sessions.json')
  await fs.writeFile(
    join(ud, 'sessions.json'),
    JSON.stringify({
      version: 1,
      openFolders: [],
      tree: [
        { id: 'pf', kind: 'folder', name: 'Lab', children: [] },
        { id: 'p1', kind: 'session', name: 'my-host', config: { ...ssh, host: '198.51.100.1' } }
      ]
    })
  )

  // Without shared files there are no sections
  let { app, page, errors } = await launch(ud)
  await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
  await expect(page.getByTestId('section-private')).toHaveCount(0)
  expect(errors).toEqual([])
  await quitApp(app, page)

  await fs.writeFile(
    file,
    JSON.stringify({
      format: 'linterm-sessions',
      version: 1,
      tree: [
        { id: 'f1', kind: 'folder', name: 'Web', children: [{ id: 's2', kind: 'session', name: 'web-02', config: { ...ssh, host: '192.0.2.11' } }] },
        { id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10' } }
      ]
    })
  )
  await fs.writeFile(
    opsFile,
    JSON.stringify({
      format: 'linterm-sessions',
      version: 1,
      tree: [{ id: 'o1', kind: 'session', name: 'db-01', config: { ...ssh, host: '192.0.2.20' } }]
    })
  )
  await fs.writeFile(
    join(ud, 'settings.json'),
    JSON.stringify({
      updateCheck: 'off',
      sharedSources: [
        { id: 'team', path: file, name: 'Team' },
        { id: 'ops', path: opsFile, name: 'Ops' }
      ]
    })
  )
  ;({ app, page, errors } = await launch(ud))
  try {
    await expect(page.getByTestId('section-private')).toContainText('Private')
    // Each shared file is a section of its own, its contents directly below without a folder for the file
    await expect(page.getByTestId('section-shared-Team')).toContainText('Team')
    await expect(page.getByTestId('section-shared-Ops')).toContainText('Ops')
    await expect(page.getByTestId('tree-item-Team')).toHaveCount(0)
    await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
    await expect(page.getByTestId('tree-item-Web')).toBeVisible()
    await expect(page.getByTestId('tree-item-web-01')).toBeVisible()
    await expect(page.getByTestId('tree-item-db-01')).toBeVisible()
    // Contents of a section start at the left edge like its header: a section does not add a level like a folder
    const header = await page.getByTestId('section-shared-Team').locator('svg').first().boundingBox()
    const folder = await page.getByTestId('tree-item-Web').getByTestId('folder-toggle').boundingBox()
    expect(Math.abs(folder!.x - header!.x)).toBeLessThan(8)
    // Names line up across sections
    const label = await page.getByTestId('tree-item-my-host').getByText('my-host').boundingBox()
    const sharedLabel = await page.getByTestId('tree-item-web-01').getByText('web-01').boundingBox()
    expect(Math.abs(sharedLabel!.x - label!.x)).toBeLessThan(2)
    await page.screenshot({ path: join(SHOTS, '41-session-sections.png') })

    // A session moved to the top level stays a personal session
    await page.getByTestId('tree-item-my-host').click({ button: 'right' })
    await page.getByTestId('move-to').click()
    await page.getByTestId('move-to-Lab').click()
    await expect
      .poll(async () => (await readJsonFile<{ tree: { name: string; children?: { name: string }[] }[] }>(join(ud, 'sessions.json')))?.tree.find((n) => n.name === 'Lab')?.children?.map((c) => c.name))
      .toEqual(['my-host'])
    await page.getByTestId('tree-item-my-host').click({ button: 'right' })
    await page.getByTestId('move-to').click()
    await page.getByRole('menuitem', { name: 'Top level' }).click()
    await expect
      .poll(async () => (await readJsonFile<{ tree: { name: string }[] }>(join(ud, 'sessions.json')))?.tree.map((n) => n.name))
      .toEqual(['Lab', 'my-host'])

    // Right click on the "Private" header offers the commands for the top level
    await page.getByTestId('section-private').click({ button: 'right' })
    await expect(page.getByTestId('tree-menu')).toContainText('New folder')
    await page.keyboard.press('Escape')

    // The "+" in the header creates a personal session at the top level
    await page.getByTestId('section-private-new').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Right click on the header of a shared file offers the commands for that file
    await page.getByTestId('section-shared-Team').click({ button: 'right' })
    await expect(page.getByTestId('tree-menu')).toContainText('Connect all (2)')
    await expect(page.getByTestId('shared-refresh')).toBeVisible()
    await page.keyboard.press('Escape')

    // A collapsed section stays collapsed after a restart
    await expect(page.getByTestId('section-shared-Team')).toHaveText('Team')
    await page.getByTestId('section-shared-Team').click()
    await expect(page.getByTestId('tree-item-web-01')).toHaveCount(0)
    // The number of sessions is shown while the section is collapsed
    await expect(page.getByTestId('section-shared-Team')).toHaveText('Team2')
    await expect(page.getByTestId('tree-item-db-01')).toBeVisible()
    await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
  ;({ app, page, errors } = await launch(ud))
  try {
    await expect(page.getByTestId('section-shared-Team')).toBeVisible()
    await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
    await expect(page.getByTestId('tree-item-db-01')).toBeVisible()
    await expect(page.getByTestId('tree-item-web-01')).toHaveCount(0)
    await page.getByTestId('section-shared-Team').click()
    await expect(page.getByTestId('tree-item-web-01')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})

test('session list: folder symbols fold the folder, closed folders show their number of sessions, sessions show their type', async () => {
  const ud = tempUserData()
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
            { id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10' } },
            { id: 'f2', kind: 'folder', name: 'Windows', children: [{ id: 's2', kind: 'session', name: 'dc-01', config: { ...ssh, protocol: 'rdp', port: 3389, host: '192.0.2.11' } }] }
          ]
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    const production = page.getByTestId('tree-item-Production')
    const windows = page.getByTestId('tree-item-Windows')
    await expect(page.getByTestId('tree-item-web-01').getByTestId('session-type-ssh')).toBeVisible()
    await expect(production).toHaveText('Production')
    await expect(windows).toHaveText('Windows1')

    await windows.getByTestId('folder-toggle').click()
    await expect(page.getByTestId('tree-item-dc-01').getByTestId('session-type-rdp')).toBeVisible()
    await expect(windows).toHaveText('Windows')

    // A double click on the name folds the folder too; the number includes the sessions in subfolders
    await production.getByText('Production').dblclick()
    await expect(page.getByTestId('tree-item-web-01')).toHaveCount(0)
    await expect(production).toHaveText('Production2')
    await production.getByText('Production').dblclick()
    await expect(page.getByTestId('tree-item-dc-01')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})
