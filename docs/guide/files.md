# File browser (SFTP)

The file browser shows the files of the active SSH session. Open it with the button in the top bar or `Ctrl+⇧+O`. It uses the existing connection; no second login is needed.

![File browser in sudo mode](../screenshots/sudo.png)

## Position

Under **Settings › File browser › Layout**, the file browser is shown next to the terminal (default) or in the sidebar in place of the session tree. In the sidebar, **Sessions** and **Files** at the top switch between the two.

![File browser in the sidebar](../screenshots/sftp-sidebar.png)

## Working with files

- **Upload**: drag files or folders from the desktop into the file browser, or use the upload button.
- **Download**: right-click a file or folder and select a target folder.
- **Rename, delete, create folders** from the context menu and the toolbar. On narrow windows, buttons that do not fit move into the **…** menu.
- **Hidden files** can be shown with the toolbar button.
- Transfers show their progress and can be cancelled.
- If a transfer that overwrites a file is cancelled or fails, the previous file is kept.

## Keyboard navigation

| Key | Action |
|---|---|
| Arrow keys, Home, End, Page Up, Page Down | Move the selection. With Shift, extend it. |
| Letters | Jump to the first entry that starts with the typed text. |
| Enter | Open the selected folder or file. |
| Backspace | Go to the parent folder and select the folder you came from. |

## Terminal editor

Double-click a file, or right-click it and select **Open in terminal editor**, to edit it on the host. The editor opens in a new tab on the same connection, without a new login, and the tab closes when you quit the editor.

![nginx.conf opened in nano in its own tab](../screenshots/terminal-editor.png)

Under **Settings › File browser › Opening files** you select the editor (nano, vim, the default editor of the host or your own command) and whether a double-click opens or downloads files.

## Sudo mode

When an action fails with “Permission denied”, LinTerm offers to retry with sudo. The file browser then works with administrator rights until you end sudo mode.

- Before the first use, a notice names the risks. It can be turned off in the dialog and turned on again under **Settings › File browser › Sudo mode**.
- The sudo password goes to `sudo` through standard input, never onto a command line. It can be saved encrypted.
- In sudo mode, the terminal editor also runs with sudo.
- After you end sudo mode, folders that need administrator rights show “Permission denied” again without asking for the password.
