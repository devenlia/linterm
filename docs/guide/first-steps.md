# First steps

![Two terminals side by side, the file browser on the right and the server load at the bottom](../screenshots/split-sftp.png)

## The window

- **Sidebar** on the left: the local terminal and connected [serial ports](./serial) at the top, below them the [session tree](./sessions) with a search field. **+** creates sessions and folders and opens import and export.
- **Start page** in the main area while no tab is open: a search field for sessions and connections and the recently used sessions.
- **Tabs** in the main area: every tab has its own connection, and terminals, remote desktops and files can be mixed freely.
- **Top bar**: the tabs, and at the right end a block with buttons for the active tab, for example the file browser, splitting and [session actions](./ssh#send-saved-password).
- **Status bar** at the bottom: CPU, memory, disk, load, uptime and network of the active Linux server. It can be turned off under **Settings › General › Status bar**.

![Start page with the recently used sessions](../screenshots/start-page.png)

## Connect to a server

1. Select **+ › New session …** or press `Ctrl+⇧+N` (`⌘N` on macOS).
2. Enter a name, the host and the username, and select the authentication method.
3. Select **Save and connect**, or double-click the session in the tree later.

On the first connection to an SSH host, LinTerm shows the host key fingerprint and asks you to confirm it. See [Host keys](./ssh#host-keys).

If a username, password, passphrase or one-time token is required, LinTerm asks for it at the top of the tab. Press Enter to connect or Esc to cancel. The other tabs stay usable in the meantime. When several connections wait for a login, LinTerm opens the next waiting tab after each login.

![Login in the tab](../screenshots/login.png)

After connecting, the name, address and folder of a session stay at the top of the terminal, with shortcuts for splitting, files (SSH) and the search. This header scrolls with the output and disappears when the terminal is cleared, for example with `clear`. It can be turned off under **Settings › Terminal › Session header**. On Windows, [commands](./command) have no header.

For a one-off connection without a saved session, open the command palette with `Ctrl+⇧+P`, type `user@host` or `user@host:port` and press Enter. LinTerm uses the SSH agent and the default keys, and otherwise asks for the password. Neither the connection nor the password is saved.

## Tabs and groups

- Drag a tab to an edge of the main area to open a new group side by side or stacked.
- `Ctrl+⇧+D` and `Ctrl+⇧+E` split the active SSH tab right or down. The new pane uses the same connection without a new login.
- `Ctrl+Tab` and `Ctrl+⇧+Tab` switch between tabs, `Ctrl+⇧+1` to `9` jump to a tab.

### Position of the tabs

**Settings › Appearance › Tab position** sets where the tabs are:

- **Top bar** (default): the tabs are in the top bar. When the view is split, the tabs of the parts at the top edge are in the top bar above their part, and parts further down have their own tab bar. The buttons at the right end always apply to the active tab, also when it is in another part. When they leave too little space for the tabs, they move into the **…** button.
- **Separate row**: the tabs have a row of their own below the top bar, and the top bar shows the name of the active tab.

### Symbols on tabs

The symbol on the left of a tab shows the type of the session: a terminal prompt for SSH, sheets of paper for SFTP, a monitor for remote desktops and a laptop for local terminals. The other [connection types](./sessions#create-and-edit-sessions) have a symbol of their own, the same as in the session tree. It is replaced while there is something to report:

| Symbol | Meaning |
|---|---|
| Dot | New output since the tab was last opened. |
| Unplugged connector | Disconnected. It is red when the connection failed or ended. |
| Key | The connection waits for the login. |
| Rotating circle | The connection is being established or an action is running. |
| Check mark, cross | The action succeeded or failed. |

A tab has the [color of its session](./sessions#create-and-edit-sessions). Sessions without a color of their own and local terminals use the [default colors](./settings#default-colors). The color of the active tab of a terminal runs out at the top of the terminal, strongest below the tab and weaker towards the sides. While the session header is visible, the color of the tab continues in the header. A remote desktop has a line in this color below the tab bar.

### Many tabs

All tabs of a tab bar have the same width. They become narrower when there are more tabs, but only as far as the names stay readable. **Settings › Appearance › When tabs do not fit** sets what happens then:

- **Scroll** (default): scroll the tab bar with the arrow buttons at its end or with the mouse wheel.
- **Drop-down list**: a button at the end of the tab bar shows the number of remaining tabs and opens their list. The active tab is always visible in the tab bar.

When you close tabs with the mouse, the remaining tabs keep their width until the mouse leaves the tab bar. This way, several tabs can be closed in a row without moving the mouse.

### Tab menu

Right-click a tab to open its menu:

| Command | Effect |
|---|---|
| **Duplicate** | Opens the same session in a new tab next to it. SSH tabs share the connection, so no new login is required. Not available for remote desktops. |
| **Split right** | Opens the same session in a new pane next to it. Not available for remote desktops. |
| **Rename tab …** | Changes the name of the tab only, not of the session. |
| **Reconnect** | Closes the connection and establishes it again. All tabs that use the connection are reconnected. Finished actions do not run again. |
| **Reopen closed tab** | Opens the tab closed last again, also with `Ctrl+⇧+Z` (`⌘⇧T` on macOS). |
| **Pin**, **Unpin** | Moves the tab to the pinned tabs at the start of the tab bar, or back to the other tabs. A pinned tab shows a pin instead of the close button; select the pin to unpin the tab. |
| **Close** | Closes the tab, also when it is pinned. |
| **Close others** | Closes all other tabs. |
| **Close tabs to the left**, **Close tabs to the right** | Closes the tabs on one side of the tab. |

- Closing several tabs never closes pinned tabs, and a middle click does not close them either.
- The commands apply to the tab bar of the tab. Tabs in other groups stay open.
- If any of the tabs are still connected or running, LinTerm asks once before it closes them. The question can be turned off under **Settings › General**.
- With the tab style **Menu**, right-click the tab menu; the commands then apply to the active tab.
- Pinned tabs are opened again at the next start, unless this is turned off (see below).

### Open tabs from the last start

Under **Settings › General › Startup**, select which tabs LinTerm opens when it starts: **All**, **Pinned** or **Off**. The default is **Pinned**. Tabs of one-off connections are not opened again. SSH and RDP tabs open disconnected; press Enter in a tab to connect.

## Command palette

`Ctrl+⇧+P` (`⌘P` on macOS) opens the command palette. It lists the recently used sessions first, marks sessions that are connected, and finds sessions and commands, for example “Open local terminal”, “Toggle files (SFTP)” or “New session …”.

![Command palette](../screenshots/palette.png)

## Language and appearance

LinTerm is available in English and German and follows the system language. The language is set under **Settings › General › Language**; the theme (system, light or dark), the interface size and the terminal font and colors under **Settings › Appearance** and **Settings › Terminal**. See [Settings](./settings).

Folders, tabs, the sidebar and dialogs open, close and move with short animations. They are left out when the operating system is set to reduce motion.
