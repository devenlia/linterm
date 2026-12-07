import { promises as fs } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { onPath } from '../support/platform'
import { expect, launch, SHOTS, tempUserData, test } from './helpers'

test.skip(!onPath('openssl'), 'needs openssl for the test certificate')

/* A minimal NTLM challenge, so that the client sends its AUTHENTICATE message with the username */

function der(tag: number, content: Buffer): Buffer {
  const n = content.length
  const len = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]
  return Buffer.concat([Buffer.from([tag, ...len]), content])
}

/** CredSSP TSRequest with one NTLM token */
function tsRequest(token: Buffer): Buffer {
  return der(0x30, Buffer.concat([der(0xa0, der(0x02, Buffer.from([6]))), der(0xa1, der(0x30, der(0x30, der(0xa0, der(0x04, token)))))]))
}

function ntlmChallenge(): Buffer {
  const utf16 = (s: string): Buffer => Buffer.from(s, 'utf16le')
  const av = (id: number, value: Buffer): Buffer => {
    const h = Buffer.alloc(4)
    h.writeUInt16LE(id, 0)
    h.writeUInt16LE(value.length, 2)
    return Buffer.concat([h, value])
  }
  const time = Buffer.alloc(8)
  time.writeBigUInt64LE((BigInt(Date.now()) + 11_644_473_600_000n) * 10_000n)
  const name = utf16('TEST')
  const info = Buffer.concat([av(2, utf16('TEST')), av(1, utf16('WIN')), av(4, utf16('test.example')), av(3, utf16('win.test.example')), av(7, time), av(0, Buffer.alloc(0))])
  const h = Buffer.alloc(56)
  h.write('NTLMSSP\0', 0, 'latin1')
  h.writeUInt32LE(2, 8)
  h.writeUInt16LE(name.length, 12)
  h.writeUInt16LE(name.length, 14)
  h.writeUInt32LE(56, 16)
  h.writeUInt32LE(0xe2898235, 20)
  randomBytes(8).copy(h, 24)
  h.writeUInt16LE(info.length, 40)
  h.writeUInt16LE(info.length, 42)
  h.writeUInt32LE(56 + name.length, 44)
  h.writeUInt8(10, 48)
  h.writeUInt16LE(19041, 50)
  h.writeUInt8(15, 55)
  return Buffer.concat([h, name, info])
}

/** Username from the NTLM AUTHENTICATE message the client sent, or null */
function ntlmUsername(data: Buffer): string | null {
  for (let i = data.indexOf('NTLMSSP\0'); i >= 0; i = data.indexOf('NTLMSSP\0', i + 1)) {
    if (data.readUInt32LE(i + 8) !== 3) continue
    const len = data.readUInt16LE(i + 36)
    const off = data.readUInt32LE(i + 40)
    return data.subarray(i + off, i + off + len).toString('utf16le')
  }
  return null
}

async function rdpUserData(port: number, session: Record<string, unknown> = {}): Promise<string> {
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
          config: { protocol: 'rdp', host: '127.0.0.1', port, username: 'alice', auth: 'password', rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false, ...session }
        }
      ]
    })
  )
  return ud
}

const openSettings = (page: Page): Promise<void> => page.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')

test('RDP: two-factor token from the settings is added to the username', async () => {
  const { key, cert } = selfSignedCert('win-2fa')
  const server = await startFakeRdp({ protocol: 2, key, cert, replyAfterTls: tsRequest(ntlmChallenge()) })
  const ud = await rdpUserData(server.port)
  const { app, page, errors } = await launch(ud)
  try {
    await expect(page.getByTestId('tree-item-Windows')).toBeVisible()
    await openSettings(page)
    await page.getByTestId('settings-nav-rdp').click()
    // The token format is shown only while the token is turned on
    await expect(page.getByTestId('rdp-token-format-separator')).toHaveCount(0)
    await page.getByRole('switch', { name: /Ask for a two-factor token/ }).click()
    await page.getByTestId('rdp-token-format-separator').fill(',')
    await expect(page.getByTestId('rdp-token-format-example')).toContainText('alice,123456')
    await page.screenshot({ path: join(SHOTS, '23-settings-rdp-token.png') })
    await page.getByRole('button', { name: 'Done' }).click()
    await expect
      .poll(async () => {
        const s = JSON.parse(await fs.readFile(join(ud, 'settings.json'), 'utf8'))
        return [s.rdpToken, s.rdpTokenFormat]
      })
      .toEqual([true, { target: 'username', position: 'end', separator: ',' }])

    // Password and token are requested together; the token is required
    await page.getByTestId('tree-item-Windows').dblclick()
    await page.getByTestId('prompt-password').fill('secret')
    await expect(page.getByTestId('prompt-submit')).toBeDisabled()
    await page.getByTestId('prompt-token').fill('123 456')
    await page.screenshot({ path: join(SHOTS, '24-rdp-token-prompt.png') })
    await page.getByTestId('prompt-submit').click()
    await page.getByTestId('hostkey-accept').click()

    // The server receives the username with the token
    await expect.poll(() => ntlmUsername(server.afterTls()), { timeout: 15_000 }).toBe('alice,123456')
    // The token does not appear in the UI
    await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'Windows')
    expect(await page.locator('body').innerText()).not.toContain('123456')
    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})

test('RDP: sessions override the two-factor token setting', async () => {
  const { key, cert } = selfSignedCert('win-2fa')
  const server = await startFakeRdp({ protocol: 2, key, cert, replyAfterTls: tsRequest(ntlmChallenge()) })
  // The token is off in the settings
  const ud = await rdpUserData(server.port)
  const { app, page, errors } = await launch(ud)
  try {
    // Without the setting, no token is requested
    await page.getByTestId('tree-item-Windows').dblclick()
    await expect(page.getByTestId('prompt-password')).toBeVisible()
    await expect(page.getByTestId('prompt-token')).toHaveCount(0)
    await page.getByRole('button', { name: 'Cancel' }).click()

    // The session asks for a token with its own format
    await page.getByTestId('tree-item-Windows').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit …' }).click()
    // The token options are collapsed while the session follows the settings
    await expect(page.getByTestId('session-options-token')).toContainText('As in the settings: do not ask')
    await page.getByTestId('session-options-token-toggle').click()
    await expect(page.getByRole('checkbox', { name: 'Use a different token format for this session' })).toHaveCount(0)
    await page.getByTestId('session-rdp-token').selectOption('on')
    await page.getByRole('checkbox', { name: 'Use a different token format for this session' }).check()
    await page.getByTestId('session-rdp-token-format').getByRole('radio', { name: 'At the start' }).click()
    await page.getByTestId('session-rdp-token-format-separator').fill(':')
    await expect(page.getByTestId('session-rdp-token-format-example')).toContainText('123456:alice')
    await page.screenshot({ path: join(SHOTS, '25-session-rdp-token.png') })
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => {
        const data = JSON.parse(await fs.readFile(join(ud, 'sessions.json'), 'utf8'))
        const c = data.tree[0].config
        return [c.rdpToken, c.rdpTokenFormat]
      })
      .toEqual(['on', { target: 'username', position: 'start', separator: ':' }])

    await page.getByTestId('tree-item-Windows').dblclick()
    await page.getByTestId('prompt-password').fill('secret')
    await page.getByTestId('prompt-token').fill('654321')
    await page.keyboard.press('Enter')
    await page.getByTestId('hostkey-accept').click()
    await expect.poll(() => ntlmUsername(server.afterTls()), { timeout: 15_000 }).toBe('654321:alice')
    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})
