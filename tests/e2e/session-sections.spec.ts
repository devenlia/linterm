import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, launch, quitApp, readJsonFile, SHOTS, tempUserData, test } from './helpers'

const ssh = { protocol: 'ssh', port: 22, auth: 'password', username: 'demo' }

test('session list: sections "Private" and "Shared" once a shared session file is set up', async () => {
  const ud = tempUserData()
  const file = join(ud, 'team.linterm-sessions.json')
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
      tree: [{ id: 's1', kind: 'session', name: 'web-01', config: { ...ssh, host: '192.0.2.10' } }]
    })
  )
  await fs.writeFile(join(ud, 'settings.json'), JSON.stringify({ updateCheck: 'off', sharedSources: [{ id: 'team', path: file, name: 'Team' }] }))
  ;({ app, page, errors } = await launch(ud))
  try {
    await expect(page.getByTestId('section-private')).toContainText('Private')
    await expect(page.getByTestId('section-private')).toContainText('1')
    await expect(page.getByTestId('section-shared')).toContainText('Shared')
    await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
    await expect(page.getByTestId('tree-item-Team')).toBeVisible()
    // Contents of a section start at the left edge, as without sections
    const header = await page.getByTestId('section-private').boundingBox()
    const row = await page.getByTestId('tree-item-my-host').boundingBox()
    expect(Math.abs(row!.x - header!.x)).toBeLessThan(2)
    await page.getByTestId('tree-item-Team').getByRole('button').click()
    await expect(page.getByTestId('tree-item-web-01')).toBeVisible()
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

    // A collapsed section stays collapsed after a restart
    await page.getByTestId('section-shared').click()
    await expect(page.getByTestId('tree-item-Team')).toHaveCount(0)
    await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
  ;({ app, page, errors } = await launch(ud))
  try {
    await expect(page.getByTestId('section-shared')).toBeVisible()
    await expect(page.getByTestId('tree-item-my-host')).toBeVisible()
    await expect(page.getByTestId('tree-item-Team')).toHaveCount(0)
    await page.getByTestId('section-shared').click()
    await expect(page.getByTestId('tree-item-Team')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await quitApp(app, page)
  }
})
