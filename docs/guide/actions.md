# Actions

Actions are your own scripts, plus files such as install scripts, configuration files or packages, that LinTerm transfers to a host and runs there. An action can run on one host or on every host in a folder.

LinTerm transfers everything over the existing SSH connection. The host downloads nothing, and no `scp`, file server or firewall rule is needed.

## Run an action

- Right-click a session or folder in the tree and select **Run action**. On a folder, the action runs on every SSH session in it.
- To run it in an open SSH session, use the actions button in the top bar, or right-click in the terminal and select **Run action**.

![Run an action on a folder of hosts](../screenshots/actions-menu.png)

Before the run, LinTerm shows the hosts and asks for the parameters.

![Parameters before the run](../screenshots/actions-run.png)

Each host gets its own tab with the live output. When several hosts are selected, the tabs open in a new group next to the current one. The tab shows ✓ or ✗ with the exit code when the script ends. Press Enter to run the action again, or Esc to close the tab.

## Create and edit actions

Open **Manage actions …** from the **+** menu of the sidebar, the actions button in the top bar or **Settings › Actions**, which also lists all saved actions. **New action** starts from scratch or from a template, for example **Install system updates**, which installs all available updates with apt, dnf, yum, zypper, pacman or apk and optionally restarts the host.

![Managing actions](../screenshots/actions-manager.png)

An action has:

| Part | Description |
|---|---|
| Name, description | Shown in the menus. |
| Script | Runs in the working folder next to the attached files, with the interpreter from its first line, for example `#!/bin/bash` or `#!/usr/bin/env python3`. Without such a line, `sh` is used. |
| Attached files | Read from this computer on every run and placed next to the script under their original name, for example `./install.sh`. |
| Parameters | Requested before each run and passed to the script as environment variables, for example `$VERSION`. Each parameter has a label and an optional default value. |
| Run with sudo | Runs the script as root. The sudo password is requested when required and can be saved; sudo is not used when you are logged in as root. |

### Session variables

Every run receives the details of the session as environment variables. They contain no passwords.

| Variable | Value |
|---|---|
| `LINTERM_SESSION` | Name of the session |
| `LINTERM_SESSION_ID` | Internal ID of the session; it does not change when the session is renamed or moved |
| `LINTERM_FOLDER` | Folder of the session in the session list, for example `Customers/Web`; empty for sessions at the top level. Sessions in a shared file start with the name of the file. |
| `LINTERM_PROTOCOL` | Protocol of the connection, for example `ssh` |
| `LINTERM_HOST` | Host name or IP address from the session |
| `LINTERM_PORT` | Port from the session |
| `LINTERM_USER` | Username that is logged in on the host |
| `LINTERM_ACTION` | Name of the action |
| `LINTERM_WORKDIR` | Temporary working folder with the script and the attached files |

The **Variables** row below the script inserts a variable at the cursor.

### Parameters detected from the script

If a shell script uses variables that are neither parameters nor defined in the script, for example `$VERSION`, the editor lists them and offers to add them as parameters, one by one or with **Add all**. A default value written as `${VERSION:-1.0}` is taken over. Nothing is added automatically.

### Secret parameters

Mark a parameter as **Secret** for passwords and tokens:

- The value is entered in a hidden field and is never stored in the action.
- It can be saved encrypted with the [master password](./security) (**Save value**).
- Before output reaches the terminal, every occurrence of the value is replaced with `***`. A script that transforms the value, for example with base64, can still print it in another form.

### Session variables

LinTerm sets these variables in every run, in addition to the parameters. Names starting with `LINTERM_` are reserved and cannot be used for parameters.

| Variable | Value |
|---|---|
| `$LINTERM_SESSION` | Name of the session |
| `$LINTERM_SESSION_ID` | Internal ID of the session; it does not change when the session is renamed or moved |
| `$LINTERM_FOLDER` | Folder of the session in the session list, e.g. `Customers/Web`; empty for sessions at the top level |
| `$LINTERM_PROTOCOL` | Protocol of the connection, e.g. `ssh` |
| `$LINTERM_HOST` | Host name or IP address from the session |
| `$LINTERM_PORT` | Port from the session |
| `$LINTERM_USER` | Username that is logged in on the host |
| `$LINTERM_ACTION` | Name of the action |
| `$LINTERM_WORKDIR` | Temporary working folder with the script and the attached files |

Variables that the script uses but does not define itself are offered as parameters in the editor.

## How actions run on the host

1. `mktemp -d` creates a working folder that only your user can read.
2. The script, the attached files and the parameter values are transferred over the standard input of separate channels; their size is checked afterwards.
3. A small launcher runs in a terminal, with `sudo` if selected. It reads the parameters and starts the script. This also works when `/tmp` is mounted `noexec`.
4. The working folder is deleted afterwards, also when the run is aborted.

Your content never appears on a command line, and the commands work with sh, bash, zsh, fish and tcsh as the login shell. The sudo password only goes into the terminal, never onto a command line or into a file.

Actions are stored in `actions.json` in the [user data folder](./installation#where-linterm-stores-its-data).
