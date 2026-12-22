# Changelog

## 1.3.0

### Upgrade notes

- **Default usernames are now saved credentials.** The default usernames for SSH and RDP are converted to entries under Settings › Credentials. Sessions are unchanged.
- **Session list order:** the session list is now sorted by name, with sessions before folders. The order set by drag and drop is kept and can be selected again under Settings › Appearance › Session list.
- **Shared session files are not trusted by default.** LinTerm shows the start command of a shared session before it runs for the first time and after a change, and refuses key files on other computers. To turn this off for a file, select "Trust this file" under Settings › Shared sessions.
- **Windows taskbar:** installing this version over an older one can remove the pinned taskbar icon one last time. Later versions keep it.
- **Downgrade:** version 1.2.0 ignores saved credentials, the target system of Windows actions and the "Secret" mark of action parameters. Back up the user data folder before you install an older version.

### Added

- **Saved credentials** (Settings › Credentials): named entries with a username, an optional password and, for RDP, an optional Windows domain, for example for a domain account that many hosts share. SSH and RDP each have their own default; a session can also select an entry. Passwords are encrypted with the master password and are never written to settings, exports or shared session files.
- **Windows actions:** actions can run PowerShell scripts on the hosts of RDP sessions. With LinTerm on Windows they run over PowerShell Remoting (WinRM, port 5985). On every platform, an action can instead be copied to a connected remote desktop and started there.
- **New action editor:** a large window with syntax highlighting, search, undo and suggestions. Parameters are created automatically from the variables that the script reads, and the action list is grouped by platform.
- **Action parameters:** parameters can be secret (hidden input, masked in the output, optionally saved encrypted) or required. Values can refer to session variables such as `${LINTERM_HOST}`, which are also available in every script.
- **Actions are easier to find:** a new page under Settings › Actions and an actions button in the top bar for SSH sessions. A new template, "Install system updates", replaces the Salt minion template; existing actions are unchanged.
- **Full screen** for SSH, RDP and local terminals (`F11`, `⌃⌘F` on macOS) and for the script editor. `F11` is no longer sent to terminal programs or the remote computer.
- **Copy files in RDP sessions:** paste local files into the remote desktop with Ctrl+V or drop them onto it, and save files copied on the remote computer to a local folder. Existing files are never overwritten.
- **Send saved password** (`Ctrl+Shift+S`, `⌘S` on macOS): answers a sudo or other password prompt in an SSH terminal with the saved password. Nothing is sent automatically.
- **Application logs** (Settings › Logging) for troubleshooting, with a selectable level. They record, for example, why a connection ended. The logs stay on this computer and contain no passwords or terminal output. An export replaces host names, usernames, paths and similar data with placeholders.
- **Trust setting per shared session file** (Settings › Shared sessions).
- **Documentation site** with a user guide: https://devenlia.github.io/linterm/

### Changed

- Session list: with shared session files, the list has a "Private" section and one section for each shared file. Sections can be collapsed.
- Shared session files that are not trusted: the saved password of the default credentials is not used. LinTerm asks for the password and can save it for the session.
- RDP: "Send Ctrl+Alt+Del" moved from the remote desktop to the top bar. `Ctrl+Alt+End` sends it as well.
- Terminal: right and middle clicks stay in LinTerm while a program such as vim or tmux uses the mouse. On macOS, Option+drag selects text in such programs.
- Security: release builds turn off Electron options that other programs could use to run code as LinTerm. Electron is updated to 45.7.0.

### Fixed

- RDP: text copied on this computer now reliably reaches the remote desktop, also right after switching to LinTerm.
- Terminal: garbled characters after sleep or a lost graphics context are redrawn.
- Terminal: after a session ends, Enter and Esc work without clicking into the terminal first.
- Settings, collapsed folders and the window size changed right before closing the window are no longer lost.
- File browser: a saved sudo password is only deleted when sudo rejects it, not after other errors.
- File browser: downloads on Windows reject file names that Windows does not allow or maps to devices.
- Windows: the setup window closes right away when LinTerm is started from the last page, and later updates keep shortcuts and taskbar pins.
- Some RDP error messages appeared in German in the English interface.
- Development builds now show the update notice for newer regular releases.

## 1.2.0

### Upgrade notes

- **Saved passwords are now protected by a master password.** After the update, LinTerm asks you to set a master password the next time it needs a saved password. Passwords saved by 1.1.x are moved over at that point; you can also delete them instead. A forgotten master password cannot be recovered: the only way out is to delete all saved passwords.
- **Downgrade:** the file with saved passwords (`secrets.json`) uses a new format. Version 1.1.x cannot read it: it renames the file to `secrets.json.corrupt-…` and starts without saved passwords. The file is not deleted.
- **Default usernames:** SSH and RDP sessions now have separate default usernames. RDP sessions keep using the previous default username until you change the new RDP default.
- **Settings layout:** the settings dialog now uses pages in a sidebar. Theme, interface size and tab style are under Appearance, the master password is under Security, and file browser options are under File browser. Session logs and shared session files have their own pages. The session editor shows rarely changed options in collapsible groups. `settings.json` and `sessions.json` are unchanged.

### Added

- **Master password for saved passwords** (Settings › Security): saved passwords are encrypted with AES-256-GCM using a key derived from the master password (scrypt); where the operating system keyring is available, it adds a second layer. LinTerm asks for the master password once per start, the first time a saved password is needed. You can change it, lock now, lock automatically after a period without use, and delete all saved passwords. While unlocked, a lock button appears in the sidebar. An info panel explains how passwords are stored and names the keyring in use (Windows DPAPI, macOS Keychain, Secret Service or KWallet).
- **Saving passwords on Linux without a keyring:** possible now; in that case only the master password protects them.
- **Session import and export:** export all sessions or a single folder to a JSON file without passwords, and import such files. Sessions can also be imported from `~/.ssh/config`, PuTTY registry exports (`.reg`), MobaXterm (`.mxtsessions`), Remmina (`.remmina`) and Remote Desktop files (`.rdp`). The import dialog can skip existing sessions and place the imported sessions in a new folder; an import can be undone.
- **Shared session files:** add a session file on a network drive (Settings › Shared sessions). It appears as its own folder in the session tree and is updated automatically. Editing is offered only when you have write permission on the file, so access can be controlled with file permissions. Changes by several users are merged; conflicting changes to the same session are refused with a message. If the file is not reachable, the last copy is shown read-only. The file contains no passwords.
- **Session logs:** the output of SSH sessions, and optionally local terminals, can be written to log files (Settings › Logging), as plain text or raw output, with optional time stamps, a file name pattern and a maximum file size. Logging can be set per session. Only output is logged, never keyboard input.
- **Settings search:** a search field (`Ctrl+F` / `⌘F`) finds settings on all pages and shows where each one is. Rarely changed options are collapsed under "Advanced".
- **Local shell selection:** select the shell for local terminals (Settings › Terminal › Local terminal): shells from `/etc/shells` on Linux and macOS; Windows PowerShell, PowerShell 7, Command Prompt and WSL distributions on Windows. Open a terminal with another shell from the tab menu, the "New" menu, the command palette, or the new context menu and "…" menu of the "Local terminal" entry in the sidebar.
- **Terminal editor tab:** double-click a file in the file browser (or press Enter) to open it in nano, vim or another terminal editor in a new tab on the same SSH connection; in sudo mode the editor runs with sudo. The double-click action and the editor can be changed under Settings › File browser.
- **File browser in the sidebar:** optionally show the file browser in the sidebar instead of on the right (Settings › File browser).
- **Keyboard navigation in the file browser:** arrow keys, Home/End, Page up/down, type-ahead search, Enter to open, Backspace for the parent folder. The list is announced by screen readers.
- **".." entry in the file browser:** outside the root folder, the file list of the SFTP file browser starts with a ".." entry that opens the parent folder (double-click or Enter), as in common file managers. It is never selected together with files, so Delete, F2 and Ctrl+A do not affect it.
- **Appearance:** select the terminal font from the fonts installed on the computer, terminal zoom (`Ctrl` + `+`/`-`/`0` or `Ctrl` + mouse wheel), line height, letter spacing, minimum contrast, interface size (80 to 150 %), and new color schemes Solarized (light), High contrast (dark) and High contrast (light).
- **RDP two-factor token:** LinTerm can ask for a token on every RDP connection and add it to the username or password in a configurable format, globally or per session. The token is never saved.
- **System keys in RDP sessions:** while a remote desktop has the focus, system keys such as the Windows key, Alt+Tab and Alt+F4 go only to the remote computer. This can be turned off under Settings › RDP › Keyboard › "Send system keys to the remote computer" (on by default). Ctrl+Alt+Del always stays local; use the Ctrl+Alt+Del button instead. On macOS, system shortcuts such as Cmd+Tab cannot be captured and stay local.
- **Separate default usernames for SSH and RDP** (Settings › SSH and Settings › RDP).
- **Development builds:** builds of the current development state are published as the pre-release `dev` for testing. The update notice never offers them.

### Changed

- New look: slate greys with a teal accent, flatter controls, the LinTerm logo in the sidebar and a new app icon.
- Session editor: the fields every session needs (connection type, host, port, username, display name, login, color) come first; rarely changed options are in collapsible groups under "Options" (Terminal, Session log, Display, Two-factor token, Notes). A collapsed group shows a summary and a "Customized" label when the session sets its own values. When a session overrides a setting, the value from the settings is shown below it, with "Use settings" to go back to it.
- RDP: when the server rejects a login, LinTerm explains the reason and what to do (for example wrong credentials, account not allowed to log in via Remote Desktop, expired or locked account) instead of showing the internal error text. A saved password is only forgotten when it is actually wrong or expired.
- File browser: toolbar buttons that do not fit into a narrow panel move into a "More actions" menu.
- File browser: after ending sudo mode in a folder that needs it, LinTerm no longer asks for the sudo password again right away; it shows "Permission denied." with options to go to the parent or home folder or to enable sudo mode.

### Fixed

- RDP: with dynamic resolution, the tab stayed black when the server kept its own desktop size (IronRDP updated).
- SSH: on a slow disk or a home folder on a network drive, connections could time out while LinTerm checked the host key, and the app could report an internal error. The connection time limit now waits for the host key check.
- RDP sessions now show their connection status (connecting, connected, error) in the session tree, as SSH sessions already did.
- The focus ring of the command palette search field was cut off.

## 1.1.2

- **RDP sign-in on the server's logon screen**: RDP sessions have a new login option, “Server logon screen” (session editor › Login). LinTerm then does not ask for a password and connects without network level authentication (NLA); you sign in on the logon screen of the server inside the tab. This makes sign-in methods of the server usable, such as two-factor authentication. The server must allow connections without NLA. Existing sessions keep password login.
- **Fixed**: RDP connections to servers with the default self-signed Windows certificate failed with “KEY_USAGE_BIT_INCORRECT”. LinTerm now falls back to TLS 1.2 with RSA key exchange for such certificates; the certificate is verified as before. This fallback has no forward secrecy – for full protection, install a Remote Desktop certificate with the key usage “Digital Signature” on the server.
- RDP: TLS errors are shown as a short message instead of the internal error text of the TLS library
- Dialogs open in the centre of the window instead of sliding in from the top left

## 1.1.1

- **Clearer texts**: error messages now say what happened and what you can do next; wording and terms are consistent across the app, and the German interface uses the formal “Sie”
- **macOS**: the app is now signed with a Developer ID and notarized by Apple, so it opens without a Gatekeeper warning
- Windows builds are not code signed yet – the README explains how to start LinTerm when SmartScreen warns

## 1.1.0

- **Update notice (opt-in)**: at the first start LinTerm asks once whether it should look for new versions. If you agree, it checks GitHub at startup and once a day and shows a notice with a download link. Nothing is downloaded or installed automatically, and no data about you or your sessions is sent. “Not now” is remembered; you can change this or check by hand under Settings › General › Updates.
- **sudo mode in the file browser**: before the file browser uses administrator rights, a warning lists the risks (full access to every file, no undo, uploaded files belong to root, the sudo password stays in memory until you end sudo mode or disconnect). You can turn it off in the dialog and back on under Settings › Behavior.
- **Hardening**: in sudo mode, file commands only accept absolute paths

## 1.0.1

Security release – please update.

- **Security**: when downloading a folder, a malicious or compromised server could send file names like `../../.bashrc` and so write files outside the chosen destination folder (e.g. into the autostart folder on Windows). LinTerm now rejects such names and only ever writes into the destination folder. Affects the normal file browser and the sudo mode.
- Build tools updated (cross-spawn, tar, typescript-eslint); the app itself was not affected

## 1.0.0

First public release.

- **English user interface**; German remains available (follows the system language, switchable under Settings › General)
- **Actions**: run scripts plus files on one host or a whole folder at the push of a button – transferred over the existing SSH connection (no scp, no download on the host), optionally with sudo, with parameters and a template “Install Salt minion”
- Local terminal as a fixed entry above the session tree
- LinTerm is now published by Devenlia (app ID `com.devenlia.linterm`, website linterm.devenlia.com)
- Fixed: very short commands could lose their exit code (also affected the sudo mode of the file browser)

## 0.1.0

First internal version.

- Session tree with folders, drag & drop, search, colors
- SSH with password, key, agent (detected automatically) and 2FA; host key verification
- RDP right in the tab (IronRDP) with TLS, NLA, dynamic resolution and clipboard
- Tabs in groups, local terminals, command palette
- SFTP file browser with sudo support
- Status bar with server load
- Passwords in the system keyring
