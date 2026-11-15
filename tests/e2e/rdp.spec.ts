import { chmodSync, mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launch, SHOTS, tempUserData, terminalText } from './helpers'

test('RDP-Session anlegen und starten (FreeRDP in eigenem Fenster)', async () => {
  // Schein-FreeRDP: prüft das Passwort von stdin, „läuft“ dann 2,5 s
  const bin = mkdtempSync(join(tmpdir(), 'linterm-fakerdp-'))
  await fs.writeFile(
    join(bin, 'xfreerdp3'),
    `#!/bin/sh
printf '%s\\n' "$@" > "${bin}/args.txt"
read -r PW
if [ "$PW" = "win-pw" ]; then echo "[INFO] connected to $2"; sleep 3.5; exit 0; fi
echo "[ERROR][com.freerdp.core] ERRCONNECT_LOGON_FAILURE" >&2
exit 131
`
  )
  chmodSync(join(bin, 'xfreerdp3'), 0o755)
  const { app, page, errors } = await launch(tempUserData(), { PATH: `${bin}:${process.env.PATH}`, WAYLAND_DISPLAY: '' })

  await page.getByTestId('empty-new-session').click()
  await page.getByRole('radio', { name: 'RDP (Remote Desktop)' }).click()
  await expect(page.getByTestId('session-port')).toHaveValue('3389')
  await expect(page.getByTestId('rdp-client-hint')).toContainText('eigenen Fenster')
  await page.getByTestId('session-host').fill('win.example')
  await page.getByTestId('session-username').fill('admin')
  await page.getByTestId('session-domain').fill('FIRMA')
  await page.getByTestId('session-name').fill('Windows')
  await page.screenshot({ path: join(SHOTS, '17-rdp-editor.png') })
  await page.getByTestId('session-save-connect').click()

  // falsches Passwort → verständliche Meldung
  await page.getByTestId('prompt-password').fill('falsch')
  await page.getByTestId('prompt-submit').click()
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('Anmeldung fehlgeschlagen')

  // Enter → neuer Versuch mit richtigem Passwort
  await page.keyboard.press('Enter')
  await page.getByTestId('prompt-password').fill('win-pw')
  await page.getByTestId('prompt-submit').click()
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('RDP-Fenster ist geöffnet')
  await expect(page.getByTestId('status-bar')).toContainText('RDP-Sitzung läuft')
  const args = await fs.readFile(join(bin, 'args.txt'), 'utf8')
  expect(args).toContain('/v:win.example:3389')
  expect(args).toContain('/d:FIRMA')
  expect(args).not.toContain('win-pw')
  await page.screenshot({ path: join(SHOTS, '18-rdp-tab.png') })

  // Fenster „geschlossen“ → Tab zeigt Ende → Esc schließt
  await expect.poll(() => terminalText(page), { timeout: 10_000 }).toContain('RDP-Sitzung beendet')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('empty-state')).toBeVisible()

  expect(errors).toEqual([])
  await app.close()
})
