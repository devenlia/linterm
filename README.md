<p align="center">
  <img src="docs/logo.png" width="96" alt="LinTerm logo">
</p>

<h1 align="center">LinTerm</h1>

<p align="center">
  A modern SSH, SFTP and RDP client for IT admins – one window for all your servers, at home or at work.<br>
  Free and open source for Linux, Windows and macOS. By <a href="https://devenlia.com">Devenlia</a>.
</p>

<p align="center">
  <a href="https://github.com/devenlia/linterm/actions/workflows/ci.yml"><img src="https://github.com/devenlia/linterm/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/devenlia/linterm/releases/latest"><img src="https://img.shields.io/github/v/release/devenlia/linterm" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#development">Development</a> ·
  <a href="#security">Security</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <img src="docs/screenshots/split-sftp.png" width="820" alt="Two terminals side by side, the file browser on the right, server load at the bottom">
</p>

## Why LinTerm

LinTerm brings everything you need to manage Linux and Windows servers into one app: a session tree for all your hosts, SSH terminals, a file browser, remote desktop and one-click scripts that run on a single host or a whole folder of hosts. It runs natively on Linux, Windows and macOS and needs no extra programs.

- **Secure by default:** host keys and RDP certificates are verified, saved passwords are encrypted with a master password, the UI is sandboxed.
- **Private:** no account, no cloud, no telemetry – your sessions stay on your machine.
- **Open:** MIT licensed, tested on every change with unit, integration and end-to-end tests.

> [!NOTE]
> **How LinTerm is built:** LinTerm is a vibecoded project – it is developed with the help of an AI coding assistant. Every change goes through the same automated checks (type checks, linter, unit, integration and end-to-end tests) and follows a written security baseline. Security issues are handled as described in [SECURITY.md](SECURITY.md).

## Features

**Sessions**
- Session tree with folders, drag & drop, search, colors and “Move to …”. Sorted by name with sessions before folders; folders first or your own drag & drop order can be set under Settings › Appearance
- Export the whole tree or a folder to a file and import it again, e.g. to pass sessions on to colleagues. Exports contain no passwords, and usernames equal to your default username and references to your saved credentials are left out, so the sessions use the default credentials of whoever imports them. Sessions that already exist are skipped when importing.
- Import sessions from `~/.ssh/config`, PuTTY (registry export `.reg`), MobaXterm (`.mxtsessions`), Remmina (`.remmina`) and Remote Desktop files (`.rdp`). SSH, SFTP and RDP connections are imported; other connection types such as Telnet or VNC are skipped.
- Shared session files on a network drive (SMB, NFS …), shown in their own “Shared” section below your private sessions, one folder per file. Several people can use and edit the same file: each change is applied to the current content of the file, so changes of others are kept, and a change to a session that someone else changed in the meantime is refused. Editing is offered only to users with write permission on the file, so access can be controlled with file permissions. The files contain no passwords; each user saves their own. If the file is not reachable, the last copy is shown read only.
- SSH (password, SSH key, SSH agent, 2FA/keyboard-interactive) and RDP
- Saved passwords, passphrases and sudo passwords encrypted with a master password, additionally protected by the system keyring where available (GNOME Keyring, KWallet, macOS Keychain, Windows DPAPI)
- Host key check on first contact, clear warning when it changes
- Saved credentials (username, password and, for RDP, a Windows domain) that several sessions share, with a default for SSH and one for RDP; sessions without their own username use the default, or select other credentials. The password of saved credentials is only used for sessions that take the username from them. “Connect as …” for one-off exceptions
- Finds the SSH agent automatically (even without `SSH_AUTH_SOCK`); default keys from `~/.ssh` like OpenSSH

<details>
<summary>Screenshots: sessions and SSH</summary>
<p align="center">
  <img src="docs/screenshots/ssh-editor.png" width="405" alt="Session editor for an SSH session">
  <img src="docs/screenshots/ssh-hostkey.png" width="405" alt="Host key confirmation on first contact">
  <img src="docs/screenshots/ssh-context-menu.png" width="405" alt="Context menu of a session">
  <img src="docs/screenshots/master-password-setup.png" width="405" alt="Setting the master password">
  <img src="docs/screenshots/master-password-settings.png" width="405" alt="Password storage in the settings">
</p>
</details>

**Workspace**
- Tabs in groups: drag a tab to an edge → new group side by side or stacked
- Every tab has its own connection – SSH, RDP and local terminals mixed freely
- Local terminal, always at the top of the sidebar, with a selectable shell: the installed shells from `/etc/shells` on Linux and macOS; Windows PowerShell, PowerShell 7, Command Prompt and installed WSL distributions on Windows
- Terminal with search, copy on select, context menu or right click = paste, middle click = paste. In programs that use the mouse, such as vim or tmux, right clicks stay with LinTerm, middle click still pastes (if turned on) and left clicks go to the program; hold Shift (Option on macOS) while dragging to select text there
- When a session ends or the connection is lost, Enter reconnects (or starts a new shell) and Esc closes the tab right away, without clicking into the terminal first
- Session logs (off by default): the terminal output of all SSH sessions, or of single sessions, written to files – plain text with optional time stamps or raw output, file names with placeholders such as `{session}` and `{date}`, a new file at a size limit; local terminals optionally too. Only output is logged, never keyboard input
- Application logs for troubleshooting (Settings › Logging): what LinTerm does, such as connections, failed requests and errors, with a selectable level from off to debug. The redacted export replaces host names, IP addresses, user names, session names, paths, URLs and key fingerprints with placeholders such as `<host-1>`, so the file can be passed on for analysis
- Status bar with CPU, memory, disk, load, uptime and network of the active server
- Session actions in the top bar for the active tab: “Send saved password” for SSH (`Ctrl+⇧+S`) and “Send Ctrl+Alt+Del” for RDP
- Send saved password: when the terminal shows a password prompt such as `[sudo] password for alice:`, the key button is highlighted and answers the prompt with one click. LinTerm uses the password of the file browser's sudo mode, the saved sudo password or the saved login password, in this order. Nothing is sent automatically; the password is sent only when the terminal shows a prompt, only once per prompt, and never to the login prompt of a nested SSH connection
- Command palette (`Ctrl+⇧+P`), light and dark mode, native window controls
- Settings on pages by topic with a search field (`Ctrl+F`) that finds a setting on any page; rarely changed options are collapsed under “Advanced”
- Appearance: terminal font selected from the installed fonts (monospace fonts first), font size also with `Ctrl` + `+`/`-`/`0` or `Ctrl` + mouse wheel, line height, letter spacing, eight terminal color schemes including high contrast, minimum contrast and interface size
- English and German (follows the system language, switchable in the settings)
- Update notice: if you agree at the first start, LinTerm asks GitHub at startup and once a day for a new version and shows a download link – nothing is installed automatically, no data about you is sent; “Check now” in the settings works anytime

<details>
<summary>Screenshots: workspace and appearance</summary>
<p align="center">
  <img src="docs/screenshots/dark.png" width="405" alt="Dark mode with a connected session">
  <img src="docs/screenshots/palette.png" width="405" alt="Command palette">
  <img src="docs/screenshots/settings-terminal.png" width="405" alt="Terminal appearance settings">
  <img src="docs/screenshots/local-shells.png" width="405" alt="New local terminal with a selected shell">
</p>
</details>

**Files (SFTP)**
- File browser next to the terminal or, if you prefer, in the sidebar in place of the session tree (switch between sessions and files at the top): upload/download (folders too, drag & drop from the desktop), rename, delete, create folders
- Keyboard navigation: arrow keys, Home/End and Page Up/Down move the selection (Shift extends it), typing the first letters of a name jumps to it, Enter opens, Backspace goes to the parent folder
- Transfers with progress and cancel
- **Terminal editor**: double-click a file (or right click → “Open in terminal editor”) to edit it on the host with nano, vim, the host's default editor or your own command. It opens in a new tab on the same connection, without a new login, and the tab closes when you quit the editor. In sudo mode the editor runs with sudo. Settings → File browser selects the editor and whether a double-click opens or downloads files
- **sudo**: on “Permission denied” LinTerm offers to retry with sudo. A warning names the risks first; you can turn it off in the dialog and back on in Settings → File browser

<details>
<summary>Screenshots: file browser</summary>
<p align="center">
  <img src="docs/screenshots/sftp-sidebar.png" width="405" alt="File browser in the sidebar in place of the session tree">
  <img src="docs/screenshots/sudo.png" width="405" alt="File browser in sudo mode">
</p>
</details>

**Actions (scripts at the push of a button)**
- Run your own scripts plus files (e.g. install scripts, configs, packages) on one host or on every host in a folder: right click → “Run action”, or the actions button in the top bar for the active SSH tab
- Managed under Settings → Actions, which also lists all saved actions
- LinTerm transfers everything over the existing SSH connection – the host downloads nothing, no scp, no firewall rules for a file server
- Parameters (e.g. a target version) are asked for before each run; optionally with sudo (password prompt, can be saved)
- Secret parameters for passwords and tokens: entered in a hidden field, never stored in the action, optionally saved encrypted with the master password, and masked as `***` in the output
- Session details are available to every script as variables: `$LINTERM_SESSION`, `$LINTERM_FOLDER`, `$LINTERM_HOST`, `$LINTERM_PORT`, `$LINTERM_USER` and more; variables that a script uses but does not define are offered as parameters in the editor
- Live output in the tab, ✓/✗ with exit code, Enter runs it again; templates “Install system updates” and “Show Windows system information” included
- Windows actions (PowerShell) for the Windows hosts of RDP sessions: with LinTerm on Windows they run over PowerShell Remoting (WinRM, port 5985) with the login of the session and show their output in a tab like other actions. On every platform they can instead be copied to a connected remote desktop as a folder, to be pasted there with Ctrl+V and started by double-clicking `run.cmd`

<details>
<summary>Screenshots: actions</summary>
<p align="center">
  <img src="docs/screenshots/actions-menu.png" width="405" alt="Run an action on a folder of hosts">
  <img src="docs/screenshots/actions-run.png" width="405" alt="Parameters before the run">
  <img src="docs/screenshots/actions-manager.png" width="405" alt="Managing actions">
</p>
</details>

**RDP (Remote Desktop)**
- Built in, no extra program: the remote desktop runs right inside the tab
- Based on [IronRDP](https://github.com/Devolutions/IronRDP) (Rust/WebAssembly) with TLS and network level authentication (NLA/CredSSP)
- Resolution follows the tab (or fixed), shared clipboard, Ctrl+Alt+Del from the top bar or with Ctrl+Alt+End
- Files over the shared clipboard: copy files or folders locally and press Ctrl+V in the remote desktop, or drop them onto it and paste them there. Files copied on the remote computer can be saved into a local folder from the bar that appears in the tab
- System keys such as the Windows key, Alt+Tab and Alt+F4 go to the remote computer while the remote desktop has the focus (Windows and Linux; can be turned off in the settings)
- Login with a password, or on the logon screen of the server for sign-in methods such as two-factor authentication (the server must allow connections without NLA)
- Two-factor tokens for solutions that expect the token as part of the username or password: LinTerm asks for the token on every connection and adds it where you configure it (before or after the username or password, with an optional separator). Set globally in the settings and per session; the token is never saved
- The certificate is confirmed on first contact and verified afterwards (like SSH host keys)

<p align="center">
  <img src="docs/screenshots/rdp-desktop.png" width="820" alt="A remote desktop in a LinTerm tab">
</p>

<details>
<summary>Screenshots: RDP</summary>
<p align="center">
  <img src="docs/screenshots/rdp-editor.png" width="405" alt="RDP session with a two-factor token">
  <img src="docs/screenshots/rdp-token-prompt.png" width="405" alt="Password and two-factor token when connecting">
  <img src="docs/screenshots/rdp-certificate.png" width="405" alt="Certificate confirmation on first contact">
</p>
</details>

## Installation

Ready-made packages are attached to every [release](https://github.com/devenlia/linterm/releases) – or build it yourself (see below).

| System | File | Note |
|---|---|---|
| Linux | `linterm_<version>_amd64.deb` | `sudo apt install ./linterm_<version>_amd64.deb` |
| Linux | `LinTerm-<version>-linux-x86_64.AppImage` | make it executable and run it |
| Windows | `LinTerm-<version>-windows-x64-setup.exe` / `…-windows-x64.zip` | not signed yet → SmartScreen: “More info” → “Run anyway” |
| macOS | `LinTerm-<version>-mac-arm64.dmg` (Apple Silicon) / `…-mac-x64.dmg` (Intel), also as `.zip` | signed and notarized – drag LinTerm into Applications |

No other program is needed for local terminals, SSH, SFTP and RDP.

**Windows builds are not code signed yet.** Windows SmartScreen therefore shows “Windows protected your PC” when you start the installer or the app for the first time. Click “More info” and then “Run anyway”. If you want to check the download, compare it with the release on GitHub or build LinTerm yourself from source. A signed Windows build is planned (see [Planned features](#planned-features)).

## Development

Requirements: Node.js ≥ 22; for the native module `node-pty` also `python3`, `make` and `g++`.

```bash
npm install          # builds native modules for Electron
npm run dev          # start the app with hot reload
npm run check        # type check, linter, unit and integration tests
npm run test:e2e     # end-to-end tests of the real app (Playwright, headless)
npm run dist:linux   # build .deb and .AppImage
npm run dist:win     # Windows: installer (needs Wine) and ZIP
npm run dist:mac     # macOS: ZIP for Intel and Apple Silicon
npm run dist:all     # everything
npm run logo         # regenerate icons from build/logo.svg
```

**Cross-building on Linux:** the Windows installer and the program icon need [Wine](https://www.winehq.org/) (without Wine you only get the ZIP). macOS apps are ad-hoc signed with [rcodesign](https://github.com/indygreg/apple-platform-rs) if it is installed (`cargo install apple-codesign`) – unsigned apps do not start on Apple Silicon. The release workflow builds all three systems on their own runners.

The end-to-end tests run without a visible window (`--ozone-platform=headless`) and always in English. `LINTERM_E2E_VISIBLE=1` shows the windows; `LINTERM_E2E_EXE=release/linux-unpacked/linterm` tests the packaged app.

The project ships its own small SSH server for the tests (`tests/support/testServer.ts`, with SFTP, sudo emulation and real command execution) – no real SSH server needed. For RDP there is an emulated server (`tests/support/fakeRdp.ts`) that speaks X.224 and TLS and checks that IronRDP starts the login.

### Releasing

Create a release on GitHub with a new tag like `v1.2.3` and publish it. The workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) then builds the packages for Linux, Windows and macOS on GitHub's runners and attaches them to the release (about 15 minutes). The version is taken from the tag. Every push and pull request runs the checks and the end-to-end tests ([`ci.yml`](.github/workflows/ci.yml)).

After every change to `main`, a workflow builds a development version and publishes it as the pre-release [`dev`](https://github.com/devenlia/linterm/releases/tag/dev), replacing the previous one ([`dev-release.yml`](.github/workflows/dev-release.yml)). Its version names the commit, for example `1.1.3-dev.42.gabc1234`. Development builds are for testing only; the update notice only looks at regular releases and never offers them. A development build shows the notice when a regular release is newer than the version it is based on.

Official macOS releases are signed with a Developer ID and notarized. The workflow needs the secrets listed at the top of [`build.yml`](.github/workflows/build.yml) for that; without them (for example in a fork) the Mac app is only ad-hoc signed.

### Translations

Texts are written in English in the code: `t('Connect')`, with placeholders `t('Connecting to {target} …', { target })`. The German translation lives in [`src/shared/locales/de.ts`](src/shared/locales/de.ts). A unit test fails if a text has no translation, if a translation is no longer used or if placeholders do not match.

### How actions work

Everything runs over the existing SSH connection (`src/main/actions/`, `src/shared/actions.ts`):

1. `mktemp -d` creates a working folder that only the user can read.
2. Script, files and parameter values each travel over the standard input of their own exec channel (`cat > …`); the size is checked with `wc -c`.
3. A small launcher runs in a terminal (PTY), with `sudo` if requested. It reads the variables and starts the script with the interpreter from its shebang line (this works even with a `noexec` `/tmp`). Afterwards it deletes the folder, also when aborted.

User content never appears on a command line. The commands themselves contain no `'`, `\` or line breaks, so sh, bash, zsh, fish and tcsh as login shell all read them the same way. LinTerm detects the sudo prompt by a random marker in the output; the password only goes into the terminal, never onto a command line or into a file.

Secret parameters travel like other parameter values, in the variables file of the working folder (readable only by the user and deleted after the run), so they never appear on a command line. Their values stay in the main process: saved values are read from the encrypted secrets store (`action:<action ID>:<name>`) when the action starts, and entered values are kept in memory only as long as a tab can run the action again. Before output reaches the terminal, the main process replaces each value (and each line of a multi-line value, from three characters) with `***`. A script that transforms a value (e.g. base64) can still print it in another form.

### How Windows actions work

Windows actions (`src/main/actions/RemotingRunner.ts`, `src/shared/remoting.ts`) do not use the RDP connection. LinTerm does not implement WinRM itself: on Windows it starts the Windows PowerShell of the local computer with a fixed launcher (`-EncodedCommand`) and sends the request as JSON over its standard input, so passwords, scripts and parameter values never appear on a command line or in a local file. The launcher opens a PSSession to the host (Negotiate: Kerberos in a domain, otherwise NTLM; outside a domain the host must be listed in `TrustedHosts`), creates a temporary working folder there, copies the attached files with `Copy-Item -ToSession`, runs the script in a separate Windows PowerShell process (`-ExecutionPolicy Bypass -File`) with the variables in its environment, and removes the folder afterwards. The password comes from the session or its credential profile; without a username, the Windows account that runs LinTerm signs in.

The copy to the remote desktop puts a folder on the clipboard of the remote computer (RDP file clipboard): the script, the attached files, `run.ps1` with the variables and `run.cmd` to start it. Actions with secret parameters cannot be copied, because the values would be stored there as plain text.

### How the terminal editor works

The editor runs on a new channel with a terminal (PTY) of the existing SSH connection (`src/main/ssh/TerminalEditor.ts`, `src/shared/editor.ts`). File names come from the server and are untrusted, and the login shell can be any shell, so the small script that starts the editor is sent hex encoded and decoded by `sh` with `awk`; the command line itself again contains no `'`, `\` or line breaks. In sudo mode, the password of the file browser's sudo mode answers the sudo prompt (detected by a random marker) through the terminal.

### How RDP works

IronRDP runs as WebAssembly in the UI and cannot open TCP connections there. That is why the main process contains a small proxy for the *RDCleanPath* protocol (`src/main/rdp/`): it only listens on `127.0.0.1`, only accepts one-time tickets for the approved destination, passes the X.224 negotiation through, performs the TLS handshake (including certificate verification) and then tunnels the data.

### Structure

```
src/
  main/        main process: SSH (ssh2), SFTP, sudo, actions, RDP proxy, local shells (node-pty), storage
  preload/     narrow, typed bridge to the UI (contextIsolation, sandbox)
  renderer/    UI: React, Tailwind, Radix UI, xterm.js, IronRDP
  shared/      shared types, schemas (zod), pure logic (tree, layout, load, actions), translations
tests/
  unit/        Vitest: logic and integration against the test SSH server
  e2e/         Playwright: the real Electron app
```

## Security

- The UI has no Node access (`contextIsolation`, `sandbox`); every IPC message is validated with zod.
- Saved passwords never leave the main process.
- sudo passwords only go to `sudo` via standard input or the terminal – never onto a command line.
- “Send saved password” never sends on its own: prompt detection only highlights the button. The main process checks again that the terminal shows a password prompt, writes the password into the terminal itself and does not send it a second time after it was rejected. Any program on the server can print text that looks like a prompt, so use it only when you started the command that asks for the password.
- Session logs contain only terminal output, not keyboard input, so passwords typed at prompts without echo are not written. Log files are created readable only by the user (on Linux and macOS); by default they are in the `session-logs` folder of the user data folder.
- Application logs never contain passwords, passphrases, tokens or terminal output; fields with such names are removed before writing. They are kept in the `logs` folder of the user data folder (at most 10 MB: five files of 2 MB), readable only by the user, and are never sent anywhere. The redacted export is a local file that works on an allowlist: technical fields stay, known private values (from sessions, settings, known hosts and this computer) and anything that looks like a host, address, path or fingerprint are replaced, and unknown fields are removed. Review the file before you pass it on.
- Exception RDP: IronRDP performs the login (NLA/CredSSP) in the UI, so the RDP password (and a two-factor token, if used) is passed there for the connection (not stored).
- Saving passwords requires a master password. A random data key encrypts every saved value with AES-256-GCM; the data key is encrypted with a key derived from the master password (scrypt, about 128 MiB) and, where available, additionally with the system keyring. The master password is requested once after the start and is never stored. Saved passwords can be locked manually or automatically after a set time without use.
- A forgotten master password cannot be recovered; the saved passwords can only be deleted. Passwords saved by version 1.1 and earlier (keyring only) are encrypted with the master password when it is set.

Data (sessions, actions, settings, known hosts, encrypted secrets) lives in the user data folder; files are written atomically with a backup:

| System | Folder |
|---|---|
| Linux | `~/.config/LinTerm/` |
| Windows | `%APPDATA%\LinTerm\` |
| macOS | `~/Library/Application Support/LinTerm/` |

Found a vulnerability? Please report it privately as described in [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Planned features

These are the next steps to make LinTerm ready for use in companies and larger teams. Ideas and help are welcome – please open an issue to discuss before starting on one.

**Signed Windows packages**
- Windows installer and app signed with a code signing certificate, so SmartScreen does not warn and AppLocker/Intune rules can allow LinTerm by publisher

**Updates**
- Download and install new versions from within LinTerm (today LinTerm only shows a notice with a download link), so security updates of LinTerm and Electron/Chromium reach every installation quickly

**Central management**
- Preset settings and policies for a whole team, set by an administrator (e.g. a file deployed by Group Policy, Intune or configuration management)
- Policies such as “do not allow saving passwords”, “do not allow trusting unknown host keys” or “disable actions”
- Shared, centrally maintained known hosts, and import of an existing `~/.ssh/known_hosts`, so users do not have to confirm host keys themselves

**Actions**
- Local log of every action run: when, which action, on which hosts, with which parameters (without passwords) and the exit codes
- Extra confirmation before an action runs on many hosts at once

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the checks and the rules for UI texts and translations, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © 2026 Devenlia
