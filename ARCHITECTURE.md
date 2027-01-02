# Architecture

An overview of how LinTerm is built, for contributors. The user documentation is at [devenlia.github.io/linterm](https://devenlia.github.io/linterm/).

## How actions work

Everything runs over the existing SSH connection (`src/main/actions/`, `src/shared/actions.ts`):

1. `mktemp -d` creates a working folder that only the user can read.
2. Script, files and parameter values each travel over the standard input of their own exec channel (`cat > …`); the size is checked with `wc -c`.
3. A small launcher runs in a terminal (PTY), with `sudo` if requested. It reads the variables and starts the script with the interpreter from its shebang line (this works even with a `noexec` `/tmp`). Afterwards it deletes the folder, also when aborted.

User content never appears on a command line. The commands themselves contain no `'`, `\` or line breaks, so sh, bash, zsh, fish and tcsh as login shell all read them the same way. LinTerm detects the sudo prompt by a random marker in the output; the password only goes into the terminal, never onto a command line or into a file.

Secret parameters travel like other parameter values, in the variables file of the working folder (readable only by the user and deleted after the run), so they never appear on a command line. Their values stay in the main process: saved values are read from the encrypted secrets store (`action:<action ID>:<name>`) when the action starts, and entered values are kept in memory only as long as a tab can run the action again. Before output reaches the terminal, the main process replaces each value (and each line of a multi-line value, from three characters) with `***`. A script that transforms a value (e.g. base64) can still print it in another form.

## How Windows actions work

Windows actions (`src/main/actions/RemotingRunner.ts`, `src/shared/remoting.ts`) do not use the RDP connection. LinTerm does not implement WinRM itself: on Windows it starts the Windows PowerShell of the local computer with a fixed launcher (`-EncodedCommand`) and sends the request as JSON over its standard input, so passwords, scripts and parameter values never appear on a command line or in a local file. The launcher opens a PSSession to the host, creates a temporary working folder there, copies the attached files with `Copy-Item -ToSession`, runs the script in a separate Windows PowerShell process (`-ExecutionPolicy Bypass`, UTF-8 output) with the variables in its environment, and removes the folder afterwards. The copy to the remote desktop puts a folder with the script, the attached files, `run.ps1` (variables) and `run.cmd` on the clipboard of the remote computer.

## How the terminal editor works

The editor runs on a new channel with a terminal (PTY) of the existing SSH connection (`src/main/ssh/TerminalEditor.ts`, `src/shared/editor.ts`). File names come from the server and are untrusted, and the login shell can be any shell, so the small script that starts the editor is sent hex encoded and decoded by `sh` with `awk`; the command line itself again contains no `'`, `\` or line breaks. In sudo mode, the password of the file browser's sudo mode answers the sudo prompt (detected by a random marker) through the terminal.

## How file transfers work

`src/main/sftp/SftpService.ts` keeps one queue per connection and runs three transfers at a time. A file is always written under a temporary name in the target folder and then replaces the target (`replaceFile.ts`), so a cancelled or failed transfer never damages an existing file. `copyFile.ts` sends several requests at the same time and remembers up to which position everything has been written. A paused or interrupted transfer continues from there, but only if size and time of the source are unchanged. Names from the server are checked before they are used in a local path.

Files edited in a local program (`LocalEdits.ts`) are downloaded into a private temporary folder, watched, and uploaded after each change, unless the file on the server has changed since. The program is started with an argument list, never through a shell, and the downloaded file is only passed to it as an argument.

## How RDP works

IronRDP runs as WebAssembly in the UI and cannot open TCP connections there. That is why the main process contains a small proxy for the *RDCleanPath* protocol (`src/main/rdp/`): it only listens on `127.0.0.1`, only accepts one-time tickets for the approved destination, passes the X.224 negotiation through, performs the TLS handshake (including certificate verification) and then tunnels the data. Until the server starts the desktop, the proxy leaves out Save Session Info messages (`activationFilter.ts`), which IronRDP does not accept that early.

## How VNC works

noVNC draws the screen in the UI. Like for RDP, a small proxy in the main process (`src/main/vnc/`) opens the TCP connection: it only listens on `127.0.0.1` and only accepts one-time tickets for the approved destination. The proxy performs the login with the server itself (no login, VNC password or macOS account) and offers the UI a connection without a login, so the password never reaches the UI. noVNC is licensed under the MPL-2.0 and used unmodified; its license text ships in `resources/licenses/`. Update the version there when the package is updated.

## How Telnet, serial ports and commands work

These sessions are streams (`src/main/stream/StreamTerminals.ts`) that use the same terminal in the UI as SSH. Telnet (`src/main/telnet/`) is a small implementation of its own; it negotiates echo, terminal type and window size and refuses other options. Serial ports (`src/main/serial/`) use the native module `serialport`, which is loaded when it is needed. The library reports no hotplug events, so the UI asks for the list of ports every two seconds while the window is visible; on Linux and macOS, the ports are only read again when the device files in `/dev` have changed.

Commands are split into arguments (`src/shared/commandLine.ts`) and started without a shell. Commands of imported sessions (`commandImported`) and of untrusted shared files need an approval first, which the main process stores and checks (`trusted_commands.json`).

## Starting the application and administrator restrictions

`src/main/index.ts` is only the entry point; it calls `startApp` (`src/main/app.ts`) with the name and version of the application. `startApp` also accepts a `Policy` (`src/main/policy.ts`): functions that are turned off, settings with a fixed value, and a limit for the auto-lock. LinTerm itself does not read restrictions from anywhere and starts without them; the interface exists for environments that build LinTerm with their own source.

Restrictions are enforced in the main process. Every IPC channel that belongs to a function (`src/main/policy.ts`) is refused while the function is turned off, whatever the UI sends; the UI only disables the matching controls. A policy can change while the application runs. The settings in effect are the settings of the user with the values of the policy on top (`src/shared/policy.ts`); `settings.json` always keeps the values of the user, and saved passwords are kept but not used while saving is turned off. The upload of local files through the RDP clipboard is handled by the WebAssembly client in the UI, so that part is only blocked there.

A restriction is different from a function that does not exist. `LinTermApi.missing` names the functions (`src/shared/appFunctions.ts`) that the environment of the windows does not provide, for example local terminals where there is no process that could start them. The windows leave out the controls, shortcuts and settings of these functions (`provides()` in `lib/provides.ts`, `needs` in `src/shared/settingsIndex.ts`). The desktop app has all functions, so its list is empty. The list only affects what is shown and is not a security measure.

`startApp` accepts two more optional parts for such environments. `hostKeyRules` names approved host keys: `verifyHostKey` (`src/main/ssh/KnownHosts.ts`) accepts them without a question and refuses every other key of that host; the user cannot override this. `openSocket` (`src/main/net/connectTcp.ts`) opens the connections of SSH, RDP, VNC and Telnet in another way than directly, for example through a gateway; host keys and certificates are checked in the same way.

## Structure

```
src/
  main/        main process: SSH (ssh2), SFTP, sudo, actions, RDP and VNC proxy, Telnet, serial ports, local shells and commands (node-pty), storage
  preload/     narrow, typed bridge to the UI (contextIsolation, sandbox)
  renderer/    UI: React, Tailwind, Radix UI, xterm.js, IronRDP, noVNC
  shared/      shared types, schemas (zod), pure logic (tree, layout, load, actions), translations
tests/
  unit/        Vitest: logic and integration against the test SSH server
  e2e/         Playwright: the real Electron app
```
