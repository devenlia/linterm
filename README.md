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

The [documentation](https://devenlia.github.io/linterm/) describes every feature in detail.

- **[Session tree](https://devenlia.github.io/linterm/guide/sessions):** folders, search, colors, drag and drop; [import and export](https://devenlia.github.io/linterm/guide/import-export) including SSH config, PuTTY, MobaXterm, Remmina and `.rdp` files; [shared session files](https://devenlia.github.io/linterm/guide/shared-sessions) on a network drive for teams
- **[Saved credentials](https://devenlia.github.io/linterm/guide/credentials):** username, password and Windows domain shared by many sessions, with a default for SSH and one for RDP
- **[SSH and terminal](https://devenlia.github.io/linterm/guide/ssh):** password, key, agent and two-factor login, host key verification, tabs and split panes, search, send a saved password to `sudo` prompts, server load in the status bar
- **[File browser (SFTP)](https://devenlia.github.io/linterm/guide/files):** next to the terminal or in the sidebar, drag and drop, keyboard navigation, sudo mode and a terminal editor for remote files
- **[Remote desktop (RDP)](https://devenlia.github.io/linterm/guide/rdp):** built in, with NLA, dynamic resolution, shared clipboard, file copy and paste, system keys and two-factor tokens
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

Ready-made packages for Linux (`.deb`, AppImage), Windows (installer, ZIP) and macOS (`.dmg`, `.zip`) are attached to every [release](https://github.com/devenlia/linterm/releases/latest). See [Installation](https://devenlia.github.io/linterm/guide/installation) for details, including the SmartScreen notice for the not yet signed Windows packages.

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

The end-to-end tests run without a visible window (`--ozone-platform=headless`) and always in English. `LINTERM_E2E_VISIBLE=1` shows the windows; `LINTERM_E2E_EXE=release/linux-unpacked/linterm` tests the packaged app; build it with `LINTERM_NO_FUSES=1` for that, because the Electron fuses of release builds turn off the inspector that Playwright uses.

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

Windows actions (`src/main/actions/RemotingRunner.ts`, `src/shared/remoting.ts`) do not use the RDP connection. LinTerm does not implement WinRM itself: on Windows it starts the Windows PowerShell of the local computer with a fixed launcher (`-EncodedCommand`) and sends the request as JSON over its standard input, so passwords, scripts and parameter values never appear on a command line or in a local file. The launcher opens a PSSession to the host, creates a temporary working folder there, copies the attached files with `Copy-Item -ToSession`, runs the script in a separate Windows PowerShell process (`-ExecutionPolicy Bypass`, UTF-8 output) with the variables in its environment, and removes the folder afterwards. The copy to the remote desktop puts a folder with the script, the attached files, `run.ps1` (variables) and `run.cmd` on the clipboard of the remote computer.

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

### Documentation

The user documentation is in [`docs/`](docs/) and is built with [VitePress](https://vitepress.dev/). `cd docs && npm install && npm run dev` starts a local preview. The workflow [`docs.yml`](.github/workflows/docs.yml) publishes it on GitHub Pages after every change on `main`. Describe new features and changed behavior there in the same pull request.

## Security

- The UI has no Node access (`contextIsolation`, `sandbox`); every IPC message is validated with zod.
- Saved passwords are encrypted with a master password and never leave the main process (exception: the RDP login runs in the UI).
- sudo passwords only go to `sudo` via standard input or the terminal – never onto a command line.
- Host keys and RDP certificates are verified on every connection.

Details: [Passwords and security](https://devenlia.github.io/linterm/guide/security). Found a vulnerability? Please report it privately as described in [SECURITY.md](SECURITY.md) instead of opening a public issue.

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
