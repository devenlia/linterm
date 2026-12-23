<p align="center">
  <img src="docs/public/logo.png" width="96" alt="LinTerm logo">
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
  <a href="https://devenlia.github.io/linterm/"><b>Documentation</b></a> ·
  <a href="https://github.com/devenlia/linterm/releases/latest">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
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

The [documentation](https://devenlia.github.io/linterm/) describes every feature in detail.

- **[Session tree](https://devenlia.github.io/linterm/guide/sessions):** folders, search, colors, drag and drop; [import and export](https://devenlia.github.io/linterm/guide/import-export) including SSH config, PuTTY, MobaXterm, Remmina and `.rdp` files; [shared session files](https://devenlia.github.io/linterm/guide/shared-sessions) on a network drive for teams
- **[Saved credentials](https://devenlia.github.io/linterm/guide/credentials):** username, password and Windows domain shared by many sessions, with a default for SSH and one for RDP
- **[SSH and terminal](https://devenlia.github.io/linterm/guide/ssh):** password, key, agent and two-factor login, host key verification, tabs and split panes, search, send a saved password to `sudo` prompts, server load in the status bar
- **[File browser (SFTP)](https://devenlia.github.io/linterm/guide/files):** next to the terminal, in the sidebar or as a tab with the files of both computers side by side, drag and drop, keyboard navigation, sudo mode and a terminal editor for remote files; SFTP sessions with two panes, a transfer queue and folder comparison
- **[Remote desktop (RDP)](https://devenlia.github.io/linterm/guide/rdp):** built in, with NLA, dynamic resolution, shared clipboard, file copy and paste, system keys and two-factor tokens
- **[Screens over VNC](https://devenlia.github.io/linterm/guide/vnc):** Macs, Linux desktops and KVM switches in a tab, with clipboard and view only mode
- **[Serial ports](https://devenlia.github.io/linterm/guide/serial) and [Telnet](https://devenlia.github.io/linterm/guide/telnet):** USB adapters appear in the sidebar when they are plugged in; speed, control lines and break from the status bar
- **[Commands on this computer](https://devenlia.github.io/linterm/guide/command):** sessions that start `docker exec`, `kubectl`, `mosh` or any other program
- **[Actions](https://devenlia.github.io/linterm/guide/actions):** your own scripts and files on one host or a whole folder of hosts, with parameters, secret values, session variables such as `$LINTERM_HOST` and sudo; PowerShell actions for the Windows hosts of RDP sessions
- **[Local terminal](https://devenlia.github.io/linterm/guide/local-terminal)** with a selectable shell, including PowerShell and WSL on Windows
- **[Passwords and security](https://devenlia.github.io/linterm/guide/security):** master password, system keyring, no telemetry; [session and application logs](https://devenlia.github.io/linterm/guide/logs) with a redacted export
- Command palette, light and dark mode, eight terminal color schemes, English and German

<p align="center">
  <img src="docs/screenshots/rdp-desktop.png" width="405" alt="A remote desktop in a LinTerm tab">
  <img src="docs/screenshots/sftp-sidebar.png" width="405" alt="File browser in the sidebar in place of the session tree">
  <img src="docs/screenshots/actions-menu.png" width="405" alt="Run an action on a folder of hosts">
  <img src="docs/screenshots/dark.png" width="405" alt="Dark mode with a connected session">
</p>

## Installation

Packages for Linux (`.deb`, AppImage), Windows (installer, ZIP) and macOS (`.dmg`, `.zip`) are attached to every [release](https://github.com/devenlia/linterm/releases/latest). See [Installation](https://devenlia.github.io/linterm/guide/installation) for details.

## Security

[Passwords and security](https://devenlia.github.io/linterm/guide/security) describes how LinTerm protects passwords, keys and connections. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

## Roadmap

The next steps aim at use in companies and larger teams. Open an issue to discuss an item before starting on it.

- Signed Windows packages, so SmartScreen does not warn and AppLocker or Intune rules can allow LinTerm by publisher
- Shared, centrally maintained known hosts and import of an existing `~/.ssh/known_hosts`
- A local log of every action run, and an extra confirmation before an action runs on many hosts

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, the checks and the rules for UI texts and translations, [ARCHITECTURE.md](ARCHITECTURE.md) describes how the app is built. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE) © 2026 Devenlia
