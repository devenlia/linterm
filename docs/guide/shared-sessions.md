# Shared session files

A team can keep its sessions in a file on a network drive (SMB, NFS or any other share mounted on the computer). Every member adds the file in LinTerm and sees the same sessions. No server is needed.

## Add a shared file

Open **Settings › Shared sessions** (also from the tree: **Shared session files …**):

- **Add file …** selects an existing file, for example one created by a colleague or an [export](./import-export).
- **Create new file …** creates an empty shared file at a location you select.

Each file appears as a section of its own in the tree, below **Private**. The section header shows the name of the file; the name can be changed in the settings and is stored only on your computer. Right-click the header for the commands of the file, for example **Refresh**.

## Editing and permissions

- Editing is offered only if you have **write permission on the file**. Access is controlled with the permissions of the file share, for example read access for the whole team and write access for administrators. Without write permission, the section of the file is marked **Read only**.
- Several people can edit the same file. Every change is applied to the current content of the file, so changes of others are kept. A change to a session that someone else changed in the meantime is refused, and the tree shows the current state.
- Before each change, LinTerm writes a backup next to the file (`<file>.bak`) if the folder allows it. The file is written in place so that owner, permissions and ACLs set by an administrator are kept.

## Passwords and usernames

Shared files contain **no passwords**. Each user saves their own password for a shared session; it is stored encrypted on the user's computer like any other [saved password](./security). Leave the username empty in shared sessions to let each user connect with their own [default credentials](./credentials#default-credentials). Sessions in shared files cannot select saved credentials.

Whether LinTerm uses the saved password of your default credentials and runs start commands without asking depends on whether you [trust the file](#trusted-and-untrusted-files).

## Trusted and untrusted files

Everyone with write permission on a shared file decides which host its sessions connect to, which start command runs there with your login and which key file is opened. You therefore decide per file whether you trust it. Open **Settings › Shared sessions** and turn on **Trust this file** for a file that only people you trust can change. New files are not trusted.

| | Untrusted file (default) | Trusted file |
| --- | --- | --- |
| Saved password of the default credentials | Not used. LinTerm asks for the password; select **Save password** to save it for that session. | Used, like for your own sessions. |
| Start commands | Shown before they run for the first time and again after a change. | Run without asking, like for your own sessions. |
| [Commands on this computer](./command) | Shown before they run for the first time and again after a change. | Run without asking, like for your own sessions. |
| Key files on another computer (for example `\\server\share\key`) | Refused. Copy the key to your computer. | Allowed. |

In both cases the username of the default credentials is used for sessions without their own username, and a password saved for a single session is used.

For an untrusted file, the start command dialog shows the command. Select **Run** to run it; LinTerm remembers this until the command changes. **Do not run** opens the terminal without the command.

Trust only files whose write permission is limited to people you trust, for example administrators. If someone else can change the file, they can make LinTerm send your password to a host they control or run commands with your login.

## Changes and offline use

LinTerm checks the file for changes every 30 seconds and when the window gets the focus. Before connecting, it waits for pending changes to be written.

If the file cannot be reached, for example without VPN, LinTerm shows the last copy read only. Connecting still works with that copy.
