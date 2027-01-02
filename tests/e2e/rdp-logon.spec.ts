import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { onPath } from '../support/platform'
import { expect, launch, SHOTS, tempUserData, test } from './helpers'

test.skip(!onPath('openssl'), 'needs openssl for the test certificate')

test('RDP: sign in on the logon screen of the server (no NLA, no password in LinTerm)', async () => {
  const { key, cert } = selfSignedCert('win-logon')
  // The server selects TLS (1) because the client does not offer CredSSP
  const server = await startFakeRdp({ protocol: 1, key, cert })
  const ud = tempUserData()
  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('empty-new-session').click()
    await page.getByTestId('session-protocol').selectOption('rdp')
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-username').fill('alice')
    await page.getByTestId('session-name').fill('Windows 2FA')
    await expect(page.getByTestId('session-password')).toBeVisible()
    await page.getByRole('radio', { name: 'Server logon screen' }).click()
    await expect(page.getByRole('radio', { name: 'Server logon screen' })).toHaveAttribute('aria-checked', 'true')
    // No password field, but a note on what this option does
    await expect(page.getByTestId('session-password')).toHaveCount(0)
    await expect(page.getByText('The server must allow connections without NLA.')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '21-rdp-server-logon.png') })
    await page.getByTestId('session-save-connect').click()

    // No password prompt: the certificate is the first question
    await expect(page.getByText('TLS certificate (win-logon)')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('prompt-password')).toHaveCount(0)
    await page.getByTestId('hostkey-accept').click()

    // X.224 Connection Request offers TLS only (RDP_NEG_REQ requestedProtocols = PROTOCOL_SSL, no CredSSP)
    await expect.poll(() => server.afterTls().length, { timeout: 15_000 }).toBeGreaterThan(0)
    const req = server.x224Requests[0]!
    expect(req.readUInt32LE(req.length - 4)).toBe(1)
    // After TLS, IronRDP starts with the MCS Connect Initial (TPKT) instead of CredSSP
    expect(server.afterTls()[0]).toBe(0x03)
    expect(server.afterTls().includes(Buffer.from('NTLMSSP'))).toBe(false)

    const saved = JSON.parse(await fs.readFile(join(ud, 'sessions.json'), 'utf8')) as { tree: { config: Record<string, unknown> }[] }
    expect(saved.tree[0]!.config).toMatchObject({ protocol: 'rdp', username: 'alice', rdpServerLogon: true })
    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
    await server.close()
  }
})

test('RDP: an unexpected answer of the server is shown without the error text of IronRDP', async () => {
  const { key, cert } = selfSignedCert('win-starting')
  // Answers the MCS Connect Initial with a packet that does not belong here
  const server = await startFakeRdp({ protocol: 1, key, cert, replyAfterTls: Buffer.from('0300000902f0800000', 'hex') })
  const { app, page } = await launch(tempUserData())
  try {
    await page.getByTestId('empty-new-session').click()
    await page.getByTestId('session-protocol').selectOption('rdp')
    await page.getByTestId('session-host').fill('127.0.0.1')
    await page.getByTestId('session-port').fill(String(server.port))
    await page.getByTestId('session-username').fill('alice')
    await page.getByTestId('session-name').fill('Starting server')
    await page.getByRole('radio', { name: 'Server logon screen' }).click()
    await page.getByTestId('session-save-connect').click()
    await page.getByTestId('hostkey-accept').click({ timeout: 15_000 })
    await expect(page.getByText('The remote desktop connection could not be established. The server may still be starting')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/RDP error|PDU|reason:/)).toHaveCount(0)
  } finally {
    await app.close()
    await server.close()
  }
})
