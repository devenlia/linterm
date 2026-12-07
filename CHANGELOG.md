# Changelog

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
