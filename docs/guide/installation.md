# Installation

Packages for every version are attached to the [releases on GitHub](https://github.com/devenlia/linterm/releases/latest). LinTerm Community Edition, called LinTerm in this documentation, needs no other program for its connections: SSH, SFTP, RDP, VNC, Telnet, serial ports and local terminals.

| System | File | Installation |
|---|---|---|
| Linux (Debian, Ubuntu and derivatives) | `linterm-community_<version>_amd64.deb` | `sudo apt install ./linterm-community_<version>_amd64.deb` |
| Linux (any distribution) | `LinTerm-Community-Edition-<version>-linux-x86_64.AppImage` | Make the file executable and run it. |
| Windows | `LinTerm-Community-Edition-<version>-windows-x64-setup.exe` | Run the installer. |
| Windows (portable) | `LinTerm-Community-Edition-<version>-windows-x64.zip` | Extract the archive and start `LinTerm Community Edition.exe`. |
| macOS (Apple Silicon) | `LinTerm-Community-Edition-<version>-mac-arm64.dmg` or `.zip` | Drag LinTerm Community Edition into Applications. |
| macOS (Intel) | `LinTerm-Community-Edition-<version>-mac-x64.dmg` or `.zip` | Drag LinTerm Community Edition into Applications. |

## Windows: SmartScreen warning

The Windows packages are not code signed yet. When you start the installer or the app for the first time, Windows SmartScreen shows “Windows protected your PC”. Select “More info” and then “Run anyway”.

To verify a download, compare it with the file attached to the release on GitHub, or build LinTerm from source (see [CONTRIBUTING.md](https://github.com/devenlia/linterm/blob/main/CONTRIBUTING.md)). Signed Windows packages are planned.

## macOS

The macOS packages are signed with a Developer ID and notarized by Apple, so they start without a warning.

## Development builds

After every change to the main branch, a development version is published as the pre-release [`dev`](https://github.com/devenlia/linterm/releases/tag/dev). Its version names the commit, for example `1.3.1-dev.42.gabc1234`. Development builds are intended for testing. The update notice never offers them, but a development build shows the notice when a newer regular release exists. Their documentation is available on this site under **Development version** in the version menu at the top.

## Updates

At the first start, LinTerm asks whether it may check for new versions. If you agree, LinTerm asks GitHub at startup and once a day whether a new release exists and shows a download link. Nothing is downloaded or installed automatically, and no data about you is sent. The check can be turned on or off under **Settings › General › Updates**, where **Check for updates now** is also available.

## Change from version 1.3 or earlier

Up to version 1.3, the application was named LinTerm. LinTerm Community Edition is installed next to it as a separate application:

1. Install LinTerm Community Edition and start it. At the first start, it copies sessions, settings, actions and confirmed host keys from the folder of the previous version.
2. Enter saved passwords and passphrases again when you connect. They are not copied, because the keyring of the operating system protects them for the previous application.
3. Uninstall the previous version. Its data stays in the `LinTerm` folder next to the new one, until you delete it.

## Where LinTerm stores its data

Sessions, actions, settings, known hosts and encrypted passwords are stored in the user data folder. Files are written atomically and a backup of the previous version is kept.

| System | Folder |
|---|---|
| Linux | `~/.config/LinTerm Community Edition/` |
| Windows | `%APPDATA%\LinTerm Community Edition\` |
| macOS | `~/Library/Application Support/LinTerm Community Edition/` |

To move LinTerm to another computer, [export your sessions](./import-export) or copy this folder while LinTerm is closed. Saved passwords can only be decrypted with your master password; see [Passwords and security](./security).
