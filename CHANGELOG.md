# Changelog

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
- Tabs in groups like VS Code, local terminals, command palette
- SFTP file browser with sudo support
- Status bar with server load
- Passwords in the system keyring
