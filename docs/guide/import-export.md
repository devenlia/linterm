# Import and export

![Sidebar menu with import and export](../screenshots/session-menu.png)

## Export

**+ › Export all sessions …** saves the whole tree to a file. Right-click a folder and select **Export folder …** to export only that folder. Use this to pass sessions on to colleagues or to move them to another computer.

- Exports contain **no passwords**.
- Usernames equal to your default username and references to your [saved credentials](./credentials) are left out, so the sessions use the default credentials of the person who imports them.
- The file is JSON (`*.linterm-sessions.json`). It is the same format as a [shared session file](./shared-sessions).

## Import

**+ › Import sessions …** reads a LinTerm export or a file from another program:

| Source | File |
|---|---|
| LinTerm | `*.linterm-sessions.json` |
| OpenSSH | `~/.ssh/config` (also with **+ › Import from SSH configuration …**) |
| PuTTY | Registry export (`.reg`) of `HKEY_CURRENT_USER\Software\SimonTatham\PuTTY\Sessions` |
| MobaXterm | Session export (`.mxtsessions`) |
| Remmina | Connection files (`.remmina`) |
| Remote Desktop Connection | `.rdp` files |

SSH, SFTP and RDP connections are imported from all programs. In addition:

- **PuTTY**: Telnet, raw and serial sessions
- **MobaXterm** and **Remmina**: VNC sessions

Other connection types are skipped and counted in the summary.

![Import dialog with a summary](../screenshots/session-import.png)

Before importing, the dialog shows how many sessions and folders the file contains and how many are skipped. Options:

- **Skip sessions that already exist**: a session already exists if protocol, host, port and username match.
- **Place the imported sessions in a new folder**: keeps the imported sessions apart from your own.

Imported sessions get new IDs, so importing the same file twice does not change existing sessions. If imported sessions have a start command, the dialog points this out, because the command runs on every connection. Sessions of the type [Command on this computer](./command) show their command before it runs for the first time. Key file paths that point to another computer (for example `\\server\share\key`) are not imported; select a key file on your computer in the session instead.

Passwords are requested when connecting and can be saved again.
