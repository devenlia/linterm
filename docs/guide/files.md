# File browser (SFTP)

The file browser shows the files of the active SSH session. Open it with the button in the top bar or `Ctrl+⇧+O`. It uses the existing connection; no second login is needed.

![File browser in sudo mode](../screenshots/sudo.png)

To work only with files, or to see the files of your computer next to those of the server, open a [file tab](#file-tabs).

The header has the color of the session. Below it is the path of the folder:

- Click a part of the path to open that folder.
- Click the pencil or the free space next to the path to type a path, for example `/etc/nginx` or `~/projects`.

Click a column heading to sort by name, date or size; a second click reverses the order. Folders always come first. The symbol of a file shows its type, for example a script, a configuration file or an archive. In a narrow panel the date is hidden.

## Position

Under **Settings › File browser › Layout**, the file browser is shown next to the terminal (default) or in the sidebar in place of the session tree. In the sidebar, **Sessions** and **Files** at the top switch between the two.

![File browser in the sidebar](../screenshots/sftp-sidebar.png)

## Working with files

- **Upload**: drag files or folders from the desktop into the file browser, or use the upload button.
- **Download**: right-click a file or folder and select a target folder.
- **Rename, delete, create folders** from the context menu and the toolbar. While items are selected, the bar at the bottom has buttons for the most common actions. On narrow windows, buttons that do not fit move into the **…** menu.
- **Hidden files** can be shown with the toolbar button.
- **Permissions …** in the context menu changes the permissions of files and folders on the server.
- Transfers show their progress, speed and remaining time. They can be paused, continued and cancelled, see [Transfers](#transfers). Several transfers are combined into one line; click it to show each of them.
- If a transfer that overwrites a file is cancelled or fails, the previous file is kept.

## Keyboard navigation

| Key | Action |
|---|---|
| Arrow keys, Home, End, Page Up, Page Down | Move the selection. With Shift, extend it. |
| Letters | Jump to the first entry that starts with the typed text. |
| Enter | Open the selected folder or file. |
| Backspace | Go to the parent folder and select the folder you came from. |
| F2 | Rename the selected item. |
| Delete | Delete the selected items. |
| Ctrl+A (⌘A on macOS) | Select all items. |
| Tab | File tabs: change to the other side. |
| F5 | File tabs: copy the selected items to the other side. |

## File tabs

A file tab shows the files of your computer on the left and those of the server on the right. It has no terminal and starts no shell on the server, so it also works with accounts that may only use SFTP. There are two ways to open one:

- Create a session with the connection type **SFTP (files)**, see [Create and edit sessions](./sessions#create-and-edit-sessions). Its start directory is opened after the login.
- Right-click an SSH session and select **Open files**. If the session is connected, the tab uses that connection without another login.

![File tab with the files of this computer and the server](../screenshots/file-tab.png)

In a file tab:

- Copy the selected items to the other side with `F5`, from the context menu or by dragging them. Drop them on a folder to copy them into it. Files from the desktop can be dropped on the server side. Copies keep the modification time.
- Click a column header to sort by name, size, time or permissions.
- Double-click the path to enter another folder.
- The star keeps bookmarks, for each session and for your computer.
- The files of your computer can be hidden with the button at the top right. In narrow tabs only the files of the server are shown.
- Deleting on the server is permanent. Files on your computer are moved to the trash.

SCP is not supported. If a server does not offer SFTP, LinTerm shows a message.

### Files that already exist

When items with the same name exist in the target folder, LinTerm shows the size and time of both and asks what to do: **Skip**, **Keep both** (the copy gets a number) or **Overwrite**. For folders, **Merge** adds the contents to the existing folder. The decision can be applied to all other conflicts of the transfer.

### Transfers

Up to three transfers run at the same time, the others wait. The list at the bottom shows progress, speed and remaining time.

- A paused transfer continues where it stopped. The same applies after a lost connection: connect again and select **Try again**. If the source has changed in the meantime, the file is copied from the start.
- Until a file is complete, it has a temporary name that starts with `.linterm-`. An existing file is replaced only after that.
- Paused transfers are not kept when the tab or LinTerm is closed.

### Compare folders

**Compare folders …** compares the two open folders including their subfolders by size and time. Nothing is changed before you select **Synchronize**.

1. Select the direction: **Update the server**, **Update this computer** or **Newer files in both directions**.
2. Select whether files that exist only on the target side are deleted. This is off by default.
3. Check the list and clear the files that are to be left out. Files that would replace a newer version are marked.

Symbolic links are skipped.

## Edit in a local program

Right-click a file and select **Edit in local program**. LinTerm downloads the file to a temporary folder, opens it in a program on your computer and uploads it each time you save it. In SFTP sessions, a double-click does the same.

- The program is set under **Settings › File browser › Opening files**. The default is the text editor of the system. Files are always opened in this program and never started themselves.
- If the file was changed on the server in the meantime, LinTerm asks before overwriting it.
- If the upload fails, the changed file is kept and the message shows where. It is uploaded after the next connection.
- The temporary files are removed when the connection is closed.

## Terminal editor

Double-click a file, or right-click it and select **Open in terminal editor**, to edit it on the host. The editor opens in a new tab on the same connection, without a new login, and the tab closes when you quit the editor.

![nginx.conf opened in nano in its own tab](../screenshots/terminal-editor.png)

Under **Settings › File browser › Opening files** you select the editor (nano, vim, the default editor of the host or your own command) and whether a double-click opens a file in the terminal editor, opens it in a local program or downloads it.

## Sudo mode

When an action fails with “Permission denied”, LinTerm offers to retry with sudo. The file browser then works with administrator rights until you end sudo mode.

- Before the first use, a notice names the risks. It can be turned off in the dialog and turned on again under **Settings › File browser › Sudo mode**.
- The sudo password goes to `sudo` through standard input, never onto a command line. It can be saved encrypted.
- In sudo mode, the terminal editor also runs with sudo.
- After you end sudo mode, folders that need administrator rights show “Permission denied” again without asking for the password.
