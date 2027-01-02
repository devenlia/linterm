# Settings

Open the settings with the gear in the sidebar or `Ctrl+,` (`⌘,` on macOS). The search field (`Ctrl+F`) finds a setting on any page. Rarely changed options are collapsed under **Advanced**.

![Settings search](../screenshots/settings-search.png)

| Page | Contents |
|---|---|
| **General** | Language, confirmations before closing tabs and quitting, server load in the status bar, [update check](./installation#updates), [tabs opened at startup](./first-steps#open-tabs-from-the-last-start). |
| **Appearance** | Theme (system, light, dark), interface size, tab style, [what happens when tabs do not fit](./first-steps#many-tabs), [default colors](#default-colors), [sort order of the session list](./sessions#sort-order). |
| **Security** | [Master password](./security#master-password), request at startup and automatic lock. |
| **Terminal** | Font and colors, cursor, [mouse and clipboard](./ssh#terminal), session header, scrollback, [shell of the local terminal](./local-terminal), [serial ports in the sidebar](./serial#open-a-port). |
| **Credentials** | [Saved credentials](./credentials) with username, password and domain. |
| **SSH** | [Default credentials](./credentials#default-credentials), [SSH agent](./ssh#ssh-agent), [keys in LinTerm](./ssh#keys-in-linterm), default keys from `~/.ssh`. |
| **RDP** | [Default credentials](./credentials#default-credentials), [two-factor token](./rdp#two-factor-tokens), [system keys](./rdp#keyboard). |
| **File browser** | [Position](./files#position), files of this computer in [file tabs](./files#file-tabs), double-click action, [local program](./files#edit-in-a-local-program) and [terminal editor](./files#terminal-editor), [sudo mode](./files#sudo-mode) notice. |
| **Actions** | Saved [actions](./actions), how to run them and **Manage actions …**. |
| **Logging** | [Session logs](./logs#session-logs) and [application logs](./logs#application-logs). |
| **Shared sessions** | [Shared session files](./shared-sessions). |

## Confirmations

LinTerm asks before it closes tabs and before it quits while connections or shells are still active. Select **Do not show again** in the question and confirm it to turn it off. The questions before closing tabs and before quitting are turned off separately, and both can be turned on again under **Settings › General › Confirmations**. The option is missing when an administrator has set the question.

## Appearance

- The terminal font is selected from the installed fonts, monospace fonts first. A font that is not installed can be entered as a custom font.
- Eight terminal color schemes are available, including two high contrast schemes. **Minimum contrast** lightens or darkens text that is hard to read on its background.
- **Interface size** scales the whole window.

### Default colors

Under **Settings › Appearance › Default colors** you select the colors of SSH, SFTP and RDP sessions and of local terminals. They apply to all sessions without a [color of their own](./sessions#create-and-edit-sessions), also to open tabs. The defaults are gray for SSH and SFTP, blue for RDP and teal for local terminals. Telnet and serial sessions use the color of SSH, VNC sessions the color of RDP, and commands the color of the local terminal.

![Dark mode with a connected session](../screenshots/dark.png)

## Settings file

Settings are stored in `settings.json` in the [user data folder](./installation#where-linterm-stores-its-data). Values that are invalid or missing are replaced with defaults when LinTerm starts.
