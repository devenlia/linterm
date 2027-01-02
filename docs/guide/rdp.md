# Remote desktop (RDP)

RDP is built in. The remote desktop runs inside the tab; no other program is needed. LinTerm uses [IronRDP](https://github.com/Devolutions/IronRDP) with TLS and network level authentication (NLA/CredSSP).

![A remote desktop in a LinTerm tab](../screenshots/rdp-desktop.png)

## Session options

![RDP session with a two-factor token](../screenshots/rdp-editor.png)

| Option | Description |
|---|---|
| Username, domain | The domain is optional, for example `COMPANY`. Sessions without a username use the default credentials from **Settings › RDP**, see [Saved credentials](./credentials). |
| Password | Optional. Saved encrypted with the [master password](./security). |
| Resolution | **Fit to tab** follows the size of the tab, or a fixed resolution. |
| Share clipboard | Text and files over the clipboard, see below. |
| Server logon screen | Logs on at the logon screen of the server instead of with NLA, for sign-in methods such as smart cards or two-factor authentication. The server must allow connections without NLA. |
| Two-factor token | See below. |

## Certificates

On the first connection, LinTerm shows the certificate of the server and asks you to confirm it. Later connections verify it, like SSH host keys. If it changes, LinTerm warns you.

![Certificate confirmation on first contact](../screenshots/rdp-certificate.png)

## Clipboard and files

With **Share clipboard**, text copied locally can be pasted in the remote desktop and the other way round.

Files work the same way:

- Copy files or folders locally and press `Ctrl+V` in the remote desktop, or drop them onto the remote desktop and paste them there.
- Files copied on the remote computer can be saved into a local folder from the bar that appears in the tab.

## Keyboard

- While the remote desktop has the focus, system keys such as the Windows key, `Alt+Tab` and `Alt+F4` go to the remote computer (Windows and Linux). This can be turned off under **Settings › RDP › Keyboard**. On macOS, `⌘Tab` stays with the local computer.
- `Ctrl+Alt+Del`: use the button in the top bar or press `Ctrl+Alt+End`.
- `F11` (`⌃⌘F` on macOS) switches LinTerm to [full screen](./sessions#full-screen) and back; it is not sent to the remote computer. With the resolution **Fit to tab**, the remote desktop then uses the whole screen.

## Two-factor tokens

Some two-factor solutions expect the token as part of the username or password. LinTerm asks for the token on every connection and adds it where you configure it: before or after the username or password, with an optional separator.

![Password and two-factor token when connecting](../screenshots/rdp-token-prompt.png)

The setting is global under **Settings › RDP › Two-factor authentication** and can be changed per session. The token is never saved.

## Errors and ended sessions

If a connection fails or the server ends a session, the tab shows the reason, for example a time limit, a restart of the server or a session taken over by another connection. Press `Enter` to connect again.

If LinTerm does not know the reason, technical details are in the [application logs](./logs#application-logs).

A server that is still starting or installing updates can accept the connection before the desktop is available. LinTerm then waits until the server shows the desktop.

## Security note

IronRDP performs the login (NLA/CredSSP) in the user interface. For this, the RDP password and a two-factor token are passed there for the connection; they are not stored there. All other saved passwords stay in the main process. See [Passwords and security](./security).
