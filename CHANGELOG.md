# Änderungen

## Unveröffentlicht

- **Aktionen**: Skripte samt Dateien per Knopfdruck auf einem Host oder einem ganzen Ordner ausführen – übertragen über die bestehende SSH-Verbindung (kein scp, kein Download auf dem Host), optional mit sudo, mit Parametern und Vorlage „Salt-Minion installieren“
- Lokales Terminal als fester Eintrag über dem Session-Baum
- Behoben: Sehr schnell endende Befehle konnten ihren Exit-Code verlieren (betraf auch den sudo-Modus des Dateibrowsers)

## 0.1.0

Erste Version.

- Session-Baum mit Ordnern, Drag & Drop, Suche, Farben
- SSH mit Passwort, Schlüssel, Agent (automatische Erkennung) und 2FA; Host-Schlüssel-Prüfung
- RDP direkt im Tab (IronRDP), mit TLS, NLA, dynamischer Auflösung und Zwischenablage
- Tabs in Gruppen wie in VS Code, lokale Terminals, Befehlspalette
- SFTP-Dateibrowser mit sudo-Unterstützung
- Statusleiste mit Server-Auslastung
- Passwörter im System-Schlüsselbund
