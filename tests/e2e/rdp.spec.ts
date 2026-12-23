import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { onPath } from '../support/platform'
import { expect, launch, SHOTS, tempUserData, test } from './helpers'

test.skip(!onPath('openssl'), 'braucht openssl für das Testzertifikat')

test('RDP im Tab: IronRDP ↔ LinTerm-Proxy ↔ Server (X.224, TLS, Zertifikat, Beginn NLA)', async () => {
  const { key, cert } = selfSignedCert('win-test')
  // Server wählt CredSSP/NLA (2) → IronRDP muss nach dem Tunnelaufbau mit CredSSP beginnen
  const server = await startFakeRdp({ protocol: 2, key, cert })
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
          config: { protocol: 'rdp', host: '127.0.0.1', port: server.port, username: 'admin', auth: 'password', color: 'blue', keepaliveSec: 30, domain: 'FIRMA', rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
        }
      ]
    })
  )
  const { app, page, errors } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Windows').dblclick()
    // Passwort → Tab zeigt „Verbinde …“
    await page.getByTestId('prompt-password').fill('geheim')
    await page.getByTestId('prompt-submit').click()
    await expect(page.getByTestId('tab-0')).toHaveAttribute('data-title', 'Windows')
    // The session tree shows the state of the RDP connection like for SSH sessions
    const treeStatus = page.getByTestId('tree-item-Windows').getByTestId('tree-status')
    await expect(treeStatus).toHaveAttribute('data-status', 'connecting')

    // Line in the color of the tab below the tab bar; the remote desktop starts below it and is not covered
    const line = await page.getByTestId('rdp-tab-line').boundingBox()
    const strip = await page.getByTestId('tab-strip').boundingBox()
    expect(line!.y).toBe(strip!.y + strip!.height)
    expect(line!.width).toBeGreaterThan(500)
    const overlay = await page.getByTestId('rdp-overlay').boundingBox()
    expect(overlay!.y).toBe(line!.y + line!.height)

    // Zertifikat beim ersten Kontakt bestätigen (wie Host-Schlüssel bei SSH)
    await expect(page.getByText('Unknown certificate')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('TLS certificate (win-test)')).toBeVisible()
    await page.screenshot({ path: join(SHOTS, '19-rdp-cert.png') })
    await page.getByTestId('hostkey-accept').click()

    // IronRDP hat die X.224-Anfrage geschickt und beginnt nach TLS mit CredSSP (ASN.1-SEQUENCE 0x30)
    await expect.poll(() => server.afterTls().length, { timeout: 15_000 }).toBeGreaterThan(0)
    expect(server.x224Requests[0]![0]).toBe(0x03) // TPKT
    expect(server.afterTls()[0]).toBe(0x30) // CredSSP TSRequest
    // NTLM-Aushandlung steckt darin
    expect(server.afterTls().includes(Buffer.from('NTLMSSP'))).toBe(true)

    // Server bricht ab → Tab zeigt verständlichen Fehler mit Neu verbinden / Schließen
    await server.close()
    await expect(page.getByTestId('rdp-overlay')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('rdp-reconnect')).toBeVisible()
    await expect(page.getByTestId('rdp-message')).toHaveText('The connection to the server ended unexpectedly.')
    await expect(treeStatus).toHaveAttribute('data-status', /^(error|closed)$/)
    await page.screenshot({ path: join(SHOTS, '20-rdp-error.png') })
    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
  }
})

// Windows creates self-signed Remote Desktop certificates with the key usage "Key Encipherment, Data Encipherment"
// but without "Digital Signature". Electron's TLS library rejects such certificates for ECDHE and TLS 1.3 handshakes.
for (const tlsMaxVersion of ['TLSv1.3', 'TLSv1.2'] as const) {
  test(`RDP: server certificate without the digital signature key usage (${tlsMaxVersion})`, async () => {
    const { key, cert } = selfSignedCert('win-keyusage', { keyUsage: 'keyEncipherment,dataEncipherment' })
    const server = await startFakeRdp({ protocol: 2, key, cert, tlsMaxVersion })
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
            config: { protocol: 'rdp', host: '127.0.0.1', port: server.port, username: 'admin', auth: 'password', color: 'blue', keepaliveSec: 30, rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
          }
        ]
      })
    )
    const { app, page } = await launch(ud)
    try {
      await page.getByTestId('tree-item-Windows').dblclick()
      await page.getByTestId('prompt-password').fill('secret')
      await page.getByTestId('prompt-submit').click()

      // The TLS handshake succeeds and the certificate is shown for confirmation instead of a TLS error
      await expect(page.getByText('TLS certificate (win-keyusage)')).toBeVisible({ timeout: 15_000 })
      await page.getByTestId('hostkey-accept').click()
      await expect.poll(() => server.afterTls().length, { timeout: 15_000 }).toBeGreaterThan(0)
      expect(server.afterTls()[0]).toBe(0x30) // CredSSP TSRequest
      // First attempt rejected by the TLS library, second one with RSA key exchange
      expect(server.x224Requests).toHaveLength(2)
      await expect(page.getByTestId('rdp-message')).not.toContainText('KEY_USAGE')
    } finally {
      await app.close()
      await server.close()
    }
  })
}

test('RDP: certificate without the digital signature key usage on a server without RSA key exchange', async () => {
  const { key, cert } = selfSignedCert('win-keyusage', { keyUsage: 'keyEncipherment,dataEncipherment' })
  const server = await startFakeRdp({ protocol: 2, key, cert, tlsMaxVersion: 'TLSv1.2', tlsCiphers: 'ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256' })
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
          config: { protocol: 'rdp', host: '127.0.0.1', port: server.port, username: 'admin', auth: 'password', color: 'blue', keepaliveSec: 30, rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
        }
      ]
    })
  )
  const { app, page } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Windows').dblclick()
    await page.getByTestId('prompt-password').fill('secret')
    await page.getByTestId('prompt-submit').click()
    await expect(page.getByTestId('rdp-message')).toContainText('Install a Remote Desktop certificate with the key usage “Digital Signature”', { timeout: 15_000 })
    expect(server.x224Requests).toHaveLength(2)
  } finally {
    await app.close()
    await server.close()
  }
})

test('RDP: readable message when the server denies the login type (NTSTATUS from CredSSP)', async () => {
  const { key, cert } = selfSignedCert('win-ntstatus')
  // CredSSP TSRequest { version 6, errorCode STATUS_LOGON_TYPE_NOT_GRANTED (0xC000015B) }
  const tsRequestError = Buffer.from('300da003020106a406020' + '4c000015b', 'hex')
  const server = await startFakeRdp({ protocol: 2, key, cert, replyAfterTls: tsRequestError })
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
          config: { protocol: 'rdp', host: '127.0.0.1', port: server.port, username: 'alice', auth: 'password', color: 'blue', keepaliveSec: 30, rdpResolution: 'dynamic', rdpClipboard: true, rdpShareHome: false }
        }
      ]
    })
  )
  const { app, page } = await launch(ud)
  try {
    await page.getByTestId('tree-item-Windows').dblclick()
    await page.getByTestId('prompt-password').fill('secret')
    await page.getByTestId('prompt-submit').click()
    await expect(page.getByText('TLS certificate (win-ntstatus)')).toBeVisible({ timeout: 15_000 })
    await page.getByTestId('hostkey-accept').click()

    await expect(page.getByTestId('rdp-message')).toHaveText(/^The server accepted the credentials, but the account is not permitted to log in this way\./, { timeout: 15_000 })
    await expect(page.getByTestId('rdp-message')).not.toContainText('CredSSP')
    await page.screenshot({ path: join(SHOTS, '22-rdp-logon-type.png') })
  } finally {
    await app.close()
    await server.close()
  }
})
