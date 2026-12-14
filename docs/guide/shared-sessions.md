# Shared session files

A team can keep its sessions in a file on a network drive (SMB, NFS or any other share mounted on the computer). Every member adds the file in LinTerm and sees the same sessions. No server is needed.

## Add a shared file

Open **Settings › Shared sessions** (also from the tree: **Shared session files …**):

- **Add file …** selects an existing file, for example one created by a colleague or an [export](./import-export).
- **Create new file …** creates an empty shared file at a location you select.

Each file appears as a top-level folder in the **Shared** section of the tree. The name can be changed in the settings; it is stored only on your computer.

## Editing and permissions

- Editing is offered only if you have **write permission on the file**. Access is controlled with the permissions of the file share, for example read access for the whole team and write access for administrators. Without write permission, the folder is marked **Read only**.
- Several people can edit the same file. Every change is applied to the current content of the file, so changes of others are kept. A change to a session that someone else changed in the meantime is refused, and the tree shows the current state.
- Before each change, LinTerm writes a backup next to the file (`<file>.bak`) if the folder allows it. The file is written in place so that owner, permissions and ACLs set by an administrator are kept.

## Passwords and usernames

Shared files contain **no passwords**. Each user saves their own password for a shared session; it is stored encrypted on the user's computer like any other [saved password](./security). Leave the username empty in shared sessions to let each user connect with their own [default credentials](./credentials#default-credentials). Sessions in shared files cannot select saved credentials.

For shared sessions, LinTerm uses the username of the default credentials but not their saved password: everyone who can change the file decides which host a session connects to. LinTerm asks for the password on the first connection; select **Save password** to save it for that session.

## Start commands and key files

Everyone with write permission on the file can change the start command of its sessions, which runs on the host with your login. LinTerm therefore shows the start command of a shared session before it runs for the first time, and again after it was changed. Select **Run** to run it; LinTerm remembers this until the command changes. **Do not run** opens the terminal without the command.

Key files of shared sessions must be on your computer. A key path that points to another computer (for example `\\server\share\key`) is refused.

## Changes and offline use

LinTerm checks the file for changes every 30 seconds and when the window gets the focus. Before connecting, it waits for pending changes to be written.

If the file cannot be reached, for example without VPN, LinTerm shows the last copy read only. Connecting still works with that copy.
