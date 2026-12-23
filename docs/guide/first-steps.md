# First steps

![Two terminals side by side, the file browser on the right and the server load at the bottom](../screenshots/split-sftp.png)

## The window

- **Sidebar** on the left: the local terminal at the top, below it the [session tree](./sessions) with a search field. **+** creates sessions and folders and opens import and export.
- **Tabs** in the main area: every tab has its own connection, and SSH, RDP and local terminals can be mixed freely.
- **Top bar**: buttons for the active tab, for example the file browser, splitting and [session actions](./ssh#send-saved-password).
- **Status bar** at the bottom: CPU, memory, disk, load, uptime and network of the active Linux server. It can be turned off under **Settings › General › Status bar**.

## Connect to a server

1. Select **+ › New session …** or press `Ctrl+⇧+N` (`⌘N` on macOS).
2. Enter a name, the host and the username, and select the authentication method.
3. Select **Save and connect**, or double-click the session in the tree later.

On the first connection to an SSH host, LinTerm shows the host key fingerprint and asks you to confirm it. See [Host keys](./ssh#host-keys).

For a one-off connection without a saved session, open the command palette with `Ctrl+⇧+P` and type `user@host`.

## Tabs and groups

- Drag a tab to an edge of the main area to open a new group side by side or stacked.
- `Ctrl+⇧+D` and `Ctrl+⇧+E` split the active SSH tab right or down. The new pane uses the same connection without a new login.
- `Ctrl+Tab` and `Ctrl+⇧+Tab` switch between tabs, `Ctrl+⇧+1` to `9` jump to a tab.

### Close and pin tabs

Right-click a tab to open its menu:

| Command | Effect |
|---|---|
| **Pin**, **Unpin** | Moves the tab to the pinned tabs at the start of the tab bar, or back to the other tabs. A pinned tab shows a pin instead of the close button; select the pin to unpin the tab. |
| **Close** | Closes the tab, also when it is pinned. |
| **Close others** | Closes all other tabs. |
| **Close tabs to the left**, **Close tabs to the right** | Closes the tabs on one side of the tab. |

- Closing several tabs never closes pinned tabs, and a middle click does not close them either.
- The commands apply to the tab bar of the tab. Tabs in other groups stay open.
- If any of the tabs are still connected or running, LinTerm asks once before it closes them. The question can be turned off under **Settings › General**.
- With the tab style **Menu**, right-click the tab menu; the commands then apply to the active tab.
- Pins last until the tab is closed or LinTerm quits.

## Command palette

`Ctrl+⇧+P` (`⌘P` on macOS) opens the command palette. It finds sessions and commands, for example “Open local terminal”, “Toggle files (SFTP)” or “New session …”.

![Command palette](../screenshots/palette.png)

## Language and appearance

LinTerm is available in English and German and follows the system language. The language is set under **Settings › General › Language**; the theme (system, light or dark), the interface size and the terminal font and colors under **Settings › Appearance** and **Settings › Terminal**. See [Settings](./settings).
