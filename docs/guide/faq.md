# FAQ

## Does LinTerm send any data?

No. LinTerm has no account, cloud or telemetry. It only connects to the hosts you open and, if you agreed at the first start, to GitHub to check for a new release. See [Privacy](./security#privacy).

## Windows shows “Windows protected your PC”

The Windows packages are not code signed yet. Select “More info” and then “Run anyway”. See [Installation](./installation#windows-smartscreen-warning).

## I forgot my master password

It cannot be recovered. Under **Settings › Security**, delete the saved passwords and set a new master password. Sessions, actions and settings are kept.

## The SSH agent is not found

LinTerm looks for the agent also without `SSH_AUTH_SOCK`. If it is not found, enter the socket path under **Settings › SSH › SSH agent**, or add your key files under **Keys in LinTerm**. See [SSH agent](./ssh#ssh-agent).

## LinTerm warns that the host key has changed

The server presents a different key than at the last connection. This happens when a server is reinstalled, but it can also mean that the connection is intercepted. Confirm the new fingerprint with the administrator of the server before you accept it.

## How do I change a password that many sessions use?

Use [saved credentials](./credentials) for these sessions. A changed password is then entered once under **Settings › Credentials**.

## How do I pass sessions on to colleagues?

[Export](./import-export) the sessions or a folder and send the file, or keep the sessions in a [shared session file](./shared-sessions) on a network drive. Passwords are never part of the file.

## Can I move from PuTTY, MobaXterm or Remmina?

Yes. **+ › Import sessions …** reads PuTTY registry exports, MobaXterm session files, Remmina files, `.rdp` files and `~/.ssh/config`. See [Import](./import-export#import).

## Copy and paste does not work in vim or tmux

Programs that use the mouse receive left clicks. Hold `Shift` while selecting (`Option` on macOS); right and middle click work as usual. See [Terminal](./ssh#terminal).

## How do I report a problem?

Open an [issue on GitHub](https://github.com/devenlia/linterm/issues). If it helps, set the log level to debug, reproduce the problem and attach a [redacted export](./logs#redacted-export) of the application logs. Report security issues privately as described in [SECURITY.md](https://github.com/devenlia/linterm/blob/main/SECURITY.md).
