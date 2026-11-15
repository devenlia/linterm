import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { selfSignedCert, startFakeRdp } from '../support/fakeRdp'
import { launch, SHOTS, tempUserData } from './helpers'

test.skip(!existsSync('/usr/bin/openssl'), 'braucht openssl für das Testzertifikat')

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

    // Zertifikat beim ersten Kontakt bestätigen (wie Host-Schlüssel bei SSH)
    await expect(page.getByText('Unbekanntes Zertifikat')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('TLS-Zertifikat (win-test)')).toBeVisible()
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
    await expect(page.getByTestId('rdp-message')).toHaveText('Die Verbindung zum Server wurde unerwartet beendet.')
    await page.screenshot({ path: join(SHOTS, '20-rdp-error.png') })
    const realErrors = errors.filter((e) => !/WebSocket|wasm|IronRDP|rdp/i.test(e))
    expect(realErrors).toEqual([])
  } finally {
    await app.close()
  }
})
