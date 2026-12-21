# Actions

Actions are your own scripts, plus files such as install scripts, configuration files or packages, that LinTerm transfers to a host and runs there. An action can run on one host or on every host in a folder. Shell script actions run on SSH sessions; [Windows actions](#windows-actions) run PowerShell scripts on the Windows hosts of RDP sessions.

LinTerm transfers everything over the existing SSH connection. The host downloads nothing, and no `scp`, file server or firewall rule is needed.

## Run an action

- Right-click a session or folder in the tree and select **Run action**. On a folder, the action runs on every SSH session in it.
- To run it in an open SSH session, use the actions button in the top bar, or right-click in the terminal and select **Run action**.

![Run an action on a folder of hosts](../screenshots/actions-menu.png)

Before the run, LinTerm shows the hosts and asks for the parameters.

![Parameters before the run](../screenshots/actions-run.png)

Each host gets its own tab with the live output. When several hosts are selected, the tabs open in a new group next to the current one. The tab shows ✓ or ✗ with the exit code when the script ends. Press Enter to run the action again, or Esc to close the tab.

## Create and edit actions

Open **Manage actions …** from the **+** menu of the sidebar, the actions button in the top bar or **Settings › Actions**, which also lists all saved actions. The window shows the list of actions on the left, the script editor in the middle and the parameters, attached files and options on the right. Changes are saved automatically.

To create an action, select **New action …**, enter a name and an optional description, and select what to start with: an empty shell script, an empty PowerShell script for Windows, or a template such as **Install system updates**, which installs all available updates with apt, dnf, yum, zypper, pacman or apk and optionally restarts the host. Select **Create and edit script** to open the script in the editor. To change the name or description later, select the edit button next to the name.

![Managing actions](../screenshots/actions-manager.png)

An action has:

| Part | Description |
|---|---|
| Name, description | Shown in the menus. Changed with the edit button. |
| Script | Runs in the working folder next to the attached files, with the interpreter from its first line, for example `#!/bin/bash` or `#!/usr/bin/env python3`. Without such a line, `sh` is used. The editor highlights shell, PowerShell, Python and Perl scripts. |
| Parameters | Requested before each run and passed to the script as environment variables, for example `$VERSION`. Each parameter has a label and an optional default value, or is secret. |
| Attached files | Read from this computer on every run and placed next to the script under their original name, for example `./install.sh`. |
| Runs on | Linux and Unix hosts of SSH sessions, or the Windows hosts of RDP sessions (see [Windows actions](#windows-actions)). |
| Run with sudo | Runs the script as root. The sudo password is requested when required and can be saved; sudo is not used when you are logged in as root. |

The editor supports undo, search (Ctrl+F) and suggestions for variables: type `$` or press Ctrl+Space.

For longer scripts, select the **Full screen** button next to the name or press `F11` (`⌃⌘F` on macOS). The editor then fills the LinTerm window, and a narrow bar at the top shows the name of the action and whether the changes are saved. Select **Parameters** to show the parameters, attached files and options as a panel over the editor. `Esc` closes the panel first, then ends full screen. `F11` and **Exit full screen** end it as well. The cursor position and the undo history stay the same. **Done** at the bottom right closes the actions window in full screen as well; the changes are saved.

### Parameters

In a shell script, every variable that the script reads but does not set itself becomes a parameter automatically, for example `$SERVER` or `${PORT:-8080}`; in a Windows action, every variable that the script reads but does not set, such as `$Server` or `$env:SERVER`, and every parameter of its `param()` block. A variable that the script sets only after checking it, for example `if (-not $Server) { $Server = Read-Host }`, or `SERVER="${SERVER:-example.com}"` in a shell script, is a parameter as well. The label is derived from the name, and a default written as `${PORT:-8080}` is taken over. The parameters are highlighted in the script, and each entry shows the lines that use it.

- When you remove a variable from the script, its parameter is removed as well, unless you changed its label or default value or made it required or secret. Such a parameter stays in the list as **Not used in the script** until you remove it.
- For scripts in other languages, for example Python, variables are not detected. Add the parameters there with **Add**.

Each parameter has these settings:

| Setting | Effect |
|---|---|
| Label | Name of the field in the run dialog. |
| Default value | Pre-filled in the run dialog. A value entered there replaces it for this run. It can contain [session variables](#session-variables-in-values), for example `${LINTERM_SESSION}`; select the **{}** button in the field to insert one. |
| **Secret** (lock button) | See [Secret parameters](#secret-parameters). |
| **Required** (asterisk button) | The action runs only after a value is entered. The run dialog marks the field as required and keeps **Run** disabled while it is empty. Secret parameters are required when they are created; turn the button off to allow a run without a value. |
| **Ignore** (crossed-out eye button) | LinTerm does not set the variable at all, so the script uses the value that the host environment or a sourced file provides. Ignored variables are listed below the parameters and can be made parameters again there. |

A parameter that is not required and left empty in the run dialog is passed as an empty value. It replaces a variable of the same name in the environment of the host; ignore the variable instead to keep that value. In shell scripts, `${NAME:-default}` uses the default for an empty value, `${NAME-default}` only when the variable is not set.

#### Recommendation: no self-assignments

LinTerm sets every parameter as an environment variable before the script starts. Lines like `CHECKMK="$CHECKMK"` or `export CHECKMK="$CHECKMK"` at the top of a script therefore have no effect and are not needed for the detection: the script can use `$CHECKMK` directly. Write the default or the check where the script needs it:

```sh
# Default if the value is empty
SITE="${SITE:-main}"
# Stop with a message if the value is missing
: "${CHECKMK_SECRET:?Enter the registration password.}"
```

In the editor, mark a parameter as **Required** instead of checking it in the script.

### Secret parameters

Select the lock button of a parameter to make it secret, for passwords and tokens, for example the password for registering a monitoring agent:

- Select **Save value …** to save the value encrypted with the [master password](./security). It is then used on every run without being requested, and the run dialog shows **The saved value is used.** Use **Enter another value** there for a single run with a different value.
- Without a saved value, the value is requested in a hidden field before each run and can be saved there with **Save value for later runs**.
- A secret parameter that is not **Required** may stay empty; the script then receives an empty value.
- The value is never stored in the action. Change or remove a saved value with the buttons next to it in the editor.
- Before output reaches the terminal, every occurrence of the value is replaced with `***`. A script that transforms the value, for example with base64, can still print it in another form.

### Session variables

Every run receives the details of the session as environment variables, in addition to the parameters. They contain no passwords. Names starting with `LINTERM_` are reserved and cannot be used for parameters.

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

Select a variable at the bottom of the right column to insert it at the cursor.

#### Session variables in values

The default value of a text parameter, and the value entered in the run dialog, can refer to session variables as `${LINTERM_HOST}` or `$LINTERM_HOST`. LinTerm replaces them with the value of each session before the script starts, also when the action runs on a whole folder. For example, the default `${LINTERM_SESSION}` passes the session name, and `agent-${LINTERM_HOST}` passes `agent-` followed by the host. Other text, other variables and unknown `LINTERM_` names are passed unchanged. Values of secret parameters are never changed.

## How actions run on the host

1. `mktemp -d` creates a working folder that only your user can read.
2. The script, the attached files and the parameter values are transferred over the standard input of separate channels; their size is checked afterwards.
3. A small launcher runs in a terminal, with `sudo` if selected. It reads the parameters and starts the script. This also works when `/tmp` is mounted `noexec`.
4. The working folder is deleted afterwards, also when the run is aborted.

Your content never appears on a command line, and the commands work with sh, bash, zsh, fish and tcsh as the login shell. The sudo password only goes into the terminal, never onto a command line or into a file.

## Windows actions

An action for **Windows (PowerShell)** runs a PowerShell script on the Windows host of an RDP session. Select the target under **Runs on** in the right column of the action editor; **New action …** also offers **Empty PowerShell script (Windows)** and the template **Show Windows system information**. Windows actions appear in **Run action** for RDP sessions, shell script actions for SSH sessions. Parameters and session variables are environment variables and PowerShell variables, for example `$env:LINTERM_HOST` or `$LINTERM_HOST`. Parameters that the script declares in a `param()` block at its start receive the values as arguments; switch and Boolean parameters and empty values keep the default of the script. **Run with sudo** does not apply.

A Windows action runs in one of two ways:

| Way | Description |
|---|---|
| Over PowerShell Remoting | Only when LinTerm runs on Windows. LinTerm signs in to the host over WinRM (port 5985) with the login of the session, transfers the script and the attached files into a temporary working folder, runs the script with Windows PowerShell and shows the output and the exit code in a tab, like other actions. Without a username in the session, the Windows account that runs LinTerm signs in. |
| Copy to remote desktop | On every platform, for a single session whose remote desktop is connected with clipboard sharing. LinTerm places a folder named `LinTerm-<action>` on the clipboard of the remote computer, with the script, the attached files, `run.ps1` and `run.cmd`. Paste it with Ctrl+V, open it and double-click `run.cmd`. The output is shown on the remote desktop. Values of secret parameters, also saved ones, are not copied: after a confirmation, the copied action asks for them with hidden input when it starts, and keeps them only in memory. The output on the remote desktop is not masked. |

PowerShell Remoting must be enabled on the host (`Enable-PSRemoting`). Outside a domain, the host must also be listed in `TrustedHosts` on the computer that runs LinTerm. The attached file names `run.cmd`, `run.ps1` and `linterm-action.ps1` are reserved for the files that LinTerm adds.

Actions are stored in `actions.json` in the [user data folder](./installation#where-linterm-stores-its-data).
