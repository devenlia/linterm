<p align="center">
  <img src="docs/logo.png" width="96" alt="LinTerm-Logo">
</p>

<h1 align="center">LinTerm</h1>

<p align="center">
  Moderner SSH- und RDP-Client mit Session-Baum für Linux – inspiriert von MobaXterm, gestaltet im Stil von macOS.
</p>

<p align="center">
  <img src="docs/screenshots/split-sftp.png" width="820" alt="Zwei Terminals nebeneinander, rechts der Dateibrowser, unten die Server-Auslastung">
</p>

## Funktionen

**Sessions**
- Session-Baum mit Ordnern, Drag & Drop, Suche, Farben und „Verschieben nach …“
- SSH (Passwort, SSH-Schlüssel, SSH-Agent, 2FA/keyboard-interactive) und RDP
- Passwörter und Passphrasen verschlüsselt im System-Schlüsselbund (GNOME Keyring, KWallet, macOS-Schlüsselbund, Windows DPAPI)
- Host-Schlüssel-Prüfung beim ersten Kontakt, deutliche Warnung bei Änderung
- Standard-Benutzername für alle Sessions; „Verbinden als …“ für einmalige Abweichungen
- SSH-Agent wird automatisch gefunden (auch ohne `SSH_AUTH_SOCK`); Standardschlüssel aus `~/.ssh` wie bei OpenSSH

**Arbeitsbereich**
- Tabs in Gruppen wie in VS Code: Tabs per Maus an den Rand ziehen → neue Gruppe nebeneinander/untereinander
- Jeder Tab hat eine eigene Verbindung – SSH, RDP und lokale Terminals beliebig gemischt
- Lokales Terminal (eigene Shell)
- Terminal mit Suche, Kopieren beim Markieren, Rechtsklick-Menü oder Rechtsklick = Einfügen, mittlere Maustaste = Einfügen
- Statusleiste mit CPU, RAM, Festplatte, Last, Laufzeit und Netzwerk des aktiven Servers
- Befehlspalette (`Strg+⇧+P`), Hell- und Dunkelmodus, native Fensterknöpfe

**Dateien (SFTP)**
- Dateibrowser neben dem Terminal: Hoch-/Herunterladen (auch Ordner, Drag & Drop vom Desktop), Umbenennen, Löschen, Ordner anlegen
- Übertragungen mit Fortschritt und Abbrechen
- **sudo**: Bei „Keine Berechtigung“ fragt LinTerm, ob die Aktion mit sudo wiederholt werden soll

**RDP**
- RDP-Sessions im selben Baum; LinTerm startet [FreeRDP](https://www.freerdp.com/) in einem eigenen Fenster
- Auflösung, geteilte Zwischenablage, Freigabe des Home-Ordners; Zertifikat wird beim ersten Kontakt gemerkt

<p align="center">
  <img src="docs/screenshots/dark.png" width="405" alt="Dunkelmodus">
  <img src="docs/screenshots/sudo.png" width="405" alt="Dateibrowser im sudo-Modus">
</p>

## Installation

Fertige Pakete (`.deb` und `.AppImage`) entstehen mit `npm run dist:linux` im Ordner `release/`.

```bash
sudo apt install ./release/linterm_<version>_amd64.deb
# oder ohne Installation
chmod +x release/LinTerm-<version>-x86_64.AppImage && ./release/LinTerm-<version>-x86_64.AppImage
```

**Für RDP** wird FreeRDP benötigt, z. B. `sudo apt install freerdp3-x11` (Ubuntu/Mint) oder `sudo dnf install freerdp` (Fedora).

## Entwicklung

Voraussetzungen: Node.js ≥ 22, für das native Modul `node-pty` außerdem `python3`, `make` und `g++`.

```bash
npm install          # baut native Module passend zu Electron
npm run dev          # App mit Hot Reload starten
npm run check        # Typprüfung, Linter, Unit- und Integrationstests
npm run test:e2e     # End-to-End-Tests der echten App (Playwright, unsichtbar)
npm run dist:linux   # .deb und .AppImage bauen
npm run logo         # Icons aus build/logo.svg neu erzeugen
```

Die End-to-End-Tests laufen ohne sichtbares Fenster (`--ozone-platform=headless`). Mit `LINTERM_E2E_VISIBLE=1` sind die Fenster sichtbar; mit `LINTERM_E2E_EXE=release/linux-unpacked/linterm` wird das fertig gepackte Programm getestet.

Für die Tests bringt das Projekt einen eigenen kleinen SSH-Server mit (`tests/support/testServer.ts`, inkl. SFTP und sudo-Nachbildung) – ein echter SSH-Server ist nicht nötig.

### Aufbau

```
src/
  main/        Hintergrundprozess: SSH (ssh2), SFTP, sudo, RDP, lokale Shells (node-pty), Speicher
  preload/     schmale, typisierte Brücke zur Oberfläche (contextIsolation, sandbox)
  renderer/    Oberfläche: React, Tailwind, Radix UI, xterm.js
  shared/      gemeinsame Typen, Schemas (zod), reine Logik (Baum, Layout, Auslastung)
tests/
  unit/        Vitest: Logik und Integration gegen den Test-SSH-Server
  e2e/         Playwright: die echte Electron-App
```

### Sicherheit

- Die Oberfläche hat keinen Node-Zugriff (`contextIsolation`, `sandbox`); jede IPC-Nachricht wird mit zod geprüft.
- Gespeicherte Passwörter verlassen nie den Hintergrundprozess.
- sudo- und RDP-Passwörter gehen nur über die Standardeingabe an `sudo -S` bzw. FreeRDP (`/from-stdin`) – nie in die Befehlszeile.
- Ohne Schlüsselbund werden keine Passwörter gespeichert.

Daten liegen unter `~/.config/LinTerm/` (Sessions, Einstellungen, bekannte Hosts, verschlüsselte Geheimnisse); Speichern erfolgt atomar mit Backup.

## Lizenz

[MIT](LICENSE)
