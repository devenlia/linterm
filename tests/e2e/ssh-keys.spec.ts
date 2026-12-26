/// <reference lib="dom" />
import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { utils } from 'ssh2'
import { expect, launch, readJsonFile, SHOTS, tempUserData, test } from './helpers'

const LONG = 'a-very-long-user-name@a-very-long-computer-name.department.example.com'

/** Texts and controls that are wider than the dialog or cut off (a path in an input or with an ellipsis may be) */
const overflowing = (dialog: Locator): Promise<string[]> =>
  dialog.evaluate((root) => {
    const box = root.getBoundingClientRect()
    return [...root.querySelectorAll<HTMLElement>('*')]
      .filter((el) => !el.hidden && !(el instanceof HTMLInputElement) && !el.closest('svg') && getComputedStyle(el).textOverflow !== 'ellipsis' && el.offsetWidth > 0)
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline' || el.getBoundingClientRect().right > box.right + 1)
      .map((el) => `${el.tagName}: ${el.textContent.slice(0, 60)}`)
  })

/** Checks the dialog in front once its animation and that of a closed dialog have ended */
async function expectFits(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.effect?.getComputedTiming().endTime === Infinity || a.playState === 'finished'))
  expect(await overflowing(page.getByRole('dialog').last())).toEqual([])
}

for (const language of ['en', 'de'] as const)
  test(`Generates an SSH key, uses it in a session and shows public keys (${language})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'linterm-ssh-keys-'))
    const ud = tempUserData({ updateCheck: 'off', language })
    await fs.writeFile(
      join(ud, 'sessions.json'),
      JSON.stringify({
        version: 1,
        openFolders: [],
        tree: [{ id: 's1', kind: 'session', name: 'Server', config: { host: '192.0.2.20', port: 22, username: 'alice', auth: 'key', keyPath: '' } }]
      })
    )
    const { app, page, errors } = await launch(ud)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1024, 700))

    // The shortcut only works once the window is ready
    await expect(page.getByTestId('tree-item-Server')).toBeVisible()
    // From the settings, with a passphrase that is not saved
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await page.getByTestId('settings-nav-ssh').click()
    await page.getByTestId('keygen-open').click()
    const path = join(dir, 'a-folder-with-a-long-name-for-keys', 'id_ed25519_for_the_production_servers')
    await page.getByTestId('keygen-comment').fill(LONG)
    await page.getByTestId('keygen-path').fill(path)
    await page.getByTestId('keygen-passphrase').fill('correct horse')
    await page.getByTestId('keygen-submit').click()
    await expect(page.getByText(language === 'de' ? 'Die Passphrasen stimmen nicht überein.' : 'The passphrases do not match.')).toBeVisible()
    await page.getByTestId('keygen-repeat').fill('correct horse')
    await page.getByTestId('keygen').getByRole('checkbox').uncheck()
    await expectFits(page)
    await page.screenshot({ path: join(SHOTS, `ssh-keygen-${language}.png`) })
    await page.getByTestId('keygen-submit').click()

    await expect(page.getByTestId('public-key')).toContainText(LONG)
    const line = (await fs.readFile(`${path}.pub`, 'utf8')).trim()
    expect(await page.getByTestId('public-key').textContent()).toBe(line)
    expect(utils.parseKey(await fs.readFile(path), 'correct horse')).not.toBeInstanceOf(Error)
    await expectFits(page)
    await page.screenshot({ path: join(SHOTS, `ssh-public-key-${language}.png`) })
    await page.getByTestId('public-key-copy').click()
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(line)
    await page.keyboard.press('Escape')

    // The key is in the list and its public key can be shown again
    await expect(page.getByTestId('agent-key')).toHaveCount(1)
    await expect.poll(async () => (await readJsonFile<{ agentKeys?: { path: string }[] }>(join(ud, 'settings.json')))?.agentKeys?.map((k) => k.path)).toEqual([path])
    await page.getByTestId('agent-key-public').scrollIntoViewIfNeeded()
    await expectFits(page)
    await page.screenshot({ path: join(SHOTS, `ssh-keys-settings-${language}.png`) })
    await page.getByTestId('agent-key-public').click()
    await expect(page.getByTestId('public-key')).toHaveText(line)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')

    // From the session editor: the session uses the new key. An existing file is not overwritten.
    await page.getByTestId('tree-item-Server').click({ button: 'right' })
    await page.getByRole('menuitem', { name: language === 'de' ? /Bearbeiten/ : /Edit/ }).click()
    await expect(page.getByTestId('session-public-key')).toHaveCount(0)
    await page.getByTestId('session-keygen').click()
    await page.getByTestId('keygen-path').fill(path)
    await page.getByTestId('keygen-submit').click()
    await expect(page.getByTestId('keygen').getByText(language === 'de' ? 'existiert bereits' : 'already exists')).toBeVisible()
    await page.getByTestId('keygen-path').fill(join(dir, 'second'))
    await page.getByTestId('keygen-submit').click()
    await expect(page.getByTestId('public-key')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByPlaceholder('~/.ssh/id_ed25519')).toHaveValue(join(dir, 'second'))
    await expectFits(page)
    await page.screenshot({ path: join(SHOTS, `ssh-keys-session-${language}.png`) })
    await page.getByTestId('session-public-key').click()
    await expect(page.getByTestId('public-key')).toHaveText((await fs.readFile(join(dir, 'second.pub'), 'utf8')).trim())
    expect(errors).toEqual([])
  })
