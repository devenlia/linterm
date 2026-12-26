# SSH and terminal

## Authentication

Each SSH session uses one of three login methods:

- **Password**: entered when connecting, or saved encrypted with the [master password](./security).
- **SSH key**: a private key file. The passphrase is requested once per connection and can be saved.
- **SSH agent**: keys from the system agent and from the keys added to LinTerm.

Servers that ask further questions, for example a one-time code for two-factor authentication (keyboard-interactive), are answered in a dialog when connecting.

### SSH agent

Under **Settings › SSH › SSH agent**, **Use system agent** uses the agent of the system, for example GNOME Keyring, `ssh-agent`, 1Password or KeePassXC. LinTerm finds the agent automatically, also without `SSH_AUTH_SOCK`, for example when started from a desktop menu. A different socket can be entered under **Socket path**.

### Keys in LinTerm

**Settings › SSH › Keys in LinTerm** holds key files that are available to agent sessions even without a system agent. Passphrases are saved encrypted with the master password.

### Generate a key

1. Select **Generate key …** under **Settings › SSH › Keys in LinTerm**, or below **Private key file** in a session that uses an SSH key.
2. Select the type. **Ed25519** is recommended. **RSA 4096** is intended for older servers and devices.
3. Enter a passphrase, or leave it empty to save the key unencrypted. **Save passphrase** saves it encrypted with the master password.
4. Select **Generate**, then **Copy**, and add the copied line to `~/.ssh/authorized_keys` on the server.

![Generate an SSH key](../screenshots/ssh-keygen.png)

The key is generated on your computer, saved in the OpenSSH format, by default in `~/.ssh`, and added to the keys in LinTerm. The public key is saved next to it with the extension `.pub`. Existing files are never overwritten.

### Show a public key

**Public key …** next to a key under **Settings › SSH › Keys in LinTerm**, or below **Private key file** in a session, shows the public key with its fingerprint and copies it. The passphrase is only required for encrypted keys in the older PEM format without a `.pub` file.

### Default keys

As in OpenSSH, `id_ed25519`, `id_ecdsa` and `id_rsa` from `~/.ssh` are tried if the agent provides no suitable key (**Settings › SSH › Fallback**).

### Default credentials

Sessions without a username use the default credentials from **Settings › SSH**, see [Saved credentials](./credentials). **Connect as …** in the context menu of a session connects once with another username or login method.

## Host keys

On the first connection to a host, LinTerm shows the fingerprint of the host key and asks you to confirm it. Compare the fingerprint with the one the administrator of the server gave you.

![Host key confirmation on first contact](../screenshots/ssh-hostkey.png)

Confirmed host keys are stored in `known_hosts.json` in the [user data folder](./installation#where-linterm-stores-its-data). If the key of a known host changes, LinTerm shows a clear warning and does not connect until you accept the new key. A changed key can mean that the server was reinstalled, but also that someone is intercepting the connection.

## Terminal

- **Search** with `Ctrl+⇧+F`.
- **Copy and paste**: selected text is copied automatically (can be turned off). Right click opens a context menu or pastes, depending on **Settings › Terminal › Mouse and clipboard**. Middle click pastes the most recently selected text, as is usual in Linux terminals.
- **Programs that use the mouse**, for example vim with `mouse=a`, tmux or htop, receive left clicks. Right clicks stay with LinTerm, and middle click still pastes if **Middle click pastes** is turned on. Hold `Shift` while dragging to select text in such programs (`Option` on macOS).
- **Split** the tab with `Ctrl+⇧+D` (right) or `Ctrl+⇧+E` (down). The new pane opens a second shell on the same connection, without a new login.
- When a connection cannot be established, the tab shows the reason below the name of the session. Select **Troubleshooting** to show what to check. Press Enter to try again or Esc to close the tab. Press Esc during a further attempt to cancel it.
- When an established connection is lost, the output stays visible and a bar below it shows the reason. Press Enter to reconnect or Esc to close the tab.
- When a session ends, for example with `exit`, press Enter to start a new shell or Esc to close the tab. The terminal keeps the focus in all cases, so there is no need to click into it first.
- **Full screen** with `F11` (`⌃⌘F` on macOS) hides everything except the terminals, see [Full screen](./sessions#full-screen).
- Font, colors, cursor and scrollback are set under **Settings › Terminal**. `Ctrl` + `+`/`-`/`0` or `Ctrl` + mouse wheel change the font size.

![Terminal appearance settings](../screenshots/settings-terminal.png)

## Input for all terminals

When the view is split into at least two terminals, **Send input to all terminals** in the top bar sends everything you type or paste to all visible SSH and local terminals, for example to run the same command on several servers.

- An orange bar shows how many terminals receive the input, and these terminals have an orange frame. The input includes passwords.
- To leave out a terminal, select the button in its tab bar. Select it again to include the terminal.
- Select **Stop** to end it. It also ends when fewer than two terminals are visible, and it is always off when LinTerm starts.

## Send saved password

The key button in the top bar (`Ctrl+⇧+S`) sends a saved password to a password prompt in the terminal, for example `[sudo] password for alice:`.

- The button is highlighted when the terminal shows a password prompt.
- LinTerm uses the password of the file browser's sudo mode, the saved sudo password or the saved login password, in this order.
- Nothing is sent automatically. The password is sent only when the terminal shows a prompt, only once per prompt and never to the login prompt of a nested SSH connection.

Any program on the server can print text that looks like a password prompt. Use the button only for commands that you started yourself.

## Server load

For Linux servers, the status bar shows CPU, memory, disk, load, uptime and network traffic of the active session. LinTerm reads these values over the existing connection. The status bar can be turned off under **Settings › General › Status bar**.

## Session logs

LinTerm can write the terminal output of SSH sessions to files. See [Logs](./logs#session-logs).
