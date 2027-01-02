# Session tree

The session tree in the sidebar holds all saved connections. Sessions can be organized in folders, searched, colored and moved by drag and drop.

![Session tree with private sessions and shared session files](../screenshots/session-sections.png)

## Folders and symbols

- Click the arrow or the folder symbol, or double-click the folder, to open or close it. A closed folder shows the number of sessions in it, including its subfolders.
- The symbol of a session shows its type, for example a prompt for SSH, sheets of paper for SFTP and a monitor for RDP, in the color of the session.
- Connected sessions are marked with a green dot.

## Create and edit sessions

**+ › New session …** (`Ctrl+⇧+N`) opens the session editor. Right-click a session or folder for **Edit …**, **Duplicate**, **Rename**, **Move to**, **Delete** and **Connect as …**.

![Session editor for an SSH session](../screenshots/ssh-editor.png)

| Field | Description |
|---|---|
| Display name | Name in the tree and on the tab. |
| Connection type | SSH (terminal), SFTP (files), RDP (Remote Desktop), [VNC](./vnc) (screen), [Telnet or raw TCP](./telnet), [serial port](./serial) or [command on this computer](./command). An SFTP session opens a [file tab](./files#file-tabs) without a terminal. |
| Host, port | Entries in the form `user@host:port` are split automatically. |
| Credentials | The default credentials, other [saved credentials](./credentials) or the username of this session. Shown when saved credentials exist. |
| Username | Leave empty to use the default credentials from the settings, or to be asked when connecting. |
| Login | SSH and SFTP: password, SSH key or SSH agent. Two-factor prompts of the server are shown when connecting. See [SSH](./ssh#authentication). |
| Password | Optional. Saved encrypted with the [master password](./security). Leave empty to be asked when connecting. |
| Color | Marks the session in the tree and on its tab, for example red for production. **Default** uses the [default color](./settings#default-colors) of the session type. |
| Start directory | SSH and SFTP. The folder that is opened after login. |
| Start command | SSH only. The command runs after login, for example `tmux attach \|\| tmux`. |
| Keepalive | Seconds between keepalive messages. Enter 0 to turn keepalive off. |
| Session log | Sessions with a terminal. Follows the settings, or logs or does not log this session. See [Logs](./logs). |
| Notes | Free text for your own notes. |

The editor only shows the fields that apply to the connection type. The options of the other types are described on their pages: [RDP](./rdp#session-options), [VNC](./vnc#session-options), [Telnet](./telnet), [serial port](./serial#settings-of-a-port) and [command](./command).

## Connect

- Double-click a session, or press Enter when it is selected.
- **Open files** in the context menu of an SSH session opens its files in a [file tab](./files#file-tabs).
- **Connect as …** connects once with another username or login method without changing the session.
- Right-click a folder and select **Run action** to run a script on all its hosts, see [Actions](./actions).

## Full screen

Full screen shows only the open sessions (terminals, files and remote desktops) on the whole screen: the window goes into full screen, and the sidebar, the top bar, the status bar and the tab bar are hidden. When the view is split, each part keeps its tab bar.

- Start it with the **Full screen** button in the top bar, with `F11` (`⌃⌘F` on macOS) or from the command palette.
- End it with the same shortcut or with the **Exit full screen** button. The bar with this button appears for a moment when full screen starts and whenever you move the pointer to the top edge of the screen.
- On Windows and Linux, the **Minimize window** button in the same bar minimizes the window without ending full screen.
- `Esc` is not used to end full screen, because terminal programs and remote desktops need it.
- All other shortcuts keep working, for example `Ctrl+Tab` to switch tabs. Full screen ends when the last tab is closed.

## Search

The search field above the tree filters sessions by name, host and username. `Ctrl+⇧+P` searches all sessions from anywhere in the app.

## Sort order

By default the tree is sorted by name with sessions before folders. Under **Settings › Appearance › Session list**, the sort order can be set to folders first or to a manual order that keeps the order set by drag and drop. Sorting only changes the display; the saved order stays as it is.

## Private and shared sessions

When [shared session files](./shared-sessions) are added, the tree is divided into sections: **Private** for your own sessions, followed by one section per shared file, named after the file. Each section shows its folders and sessions directly below the header. Click a header to collapse or expand the section; a collapsed section shows its number of sessions. Point to the header of **Private** to create a session, or to the header of a shared file to refresh it. The header of a shared file also shows whether the file is read only or not reachable, and the file path as a tooltip. Without shared files, the tree shows your sessions without sections.

Dragging a session between your own sessions and a shared file, or using **Copy to**, copies it. Sessions are never moved out of a shared file by accident.
