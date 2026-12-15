# Saved credentials

Saved credentials hold a username, a password and, for RDP, a Windows domain. Several sessions can use the same credentials, so a changed password only has to be entered once.

## Create credentials

Open **Settings › Credentials** and select **Add credentials …**:

| Field | Description |
|---|---|
| Name | Shown when selecting credentials. Leave empty to show the username. |
| Username | Required. |
| Password | Optional. Saved encrypted with the [master password](./security). Leave empty to be asked when connecting. |
| Domain | Used for RDP sessions, for example `COMPANY`. For SSH, include the domain in the username if the host requires it, for example `alice@company.example.com`. |

When credentials are removed, their saved password is deleted as well.

## Default credentials

**Settings › SSH › Default credentials** and **Settings › RDP › Default credentials** select the credentials that SSH and RDP sessions use when they have no username of their own. SSH and RDP can use different credentials, for example a Linux account and a Windows domain account.

## Credentials in a session

The **Credentials** field in the session editor offers:

- **Default**: the default credentials for the protocol of the session.
- Any saved credentials by name.
- **Username of this session**: the session has its own username and, optionally, its own password.

The field is shown only when saved credentials exist. Otherwise the session editor shows the username field directly.

## Which password is used

1. The password saved in the session, if any.
2. The password of the credentials, but only if the session takes its username from them. A session with its own username never receives the password of saved credentials.
3. Otherwise LinTerm asks when connecting.

If the server rejects the password of the credentials, LinTerm asks for the password and keeps the saved one unchanged. A domain entered in an RDP session overrides the domain of the credentials.

## Export and shared session files

Exports and [shared session files](./shared-sessions) never contain references to your credentials, because they only exist on your computer. Sessions without their own username use the default credentials of the person who imports or opens them. Sessions in shared files cannot select saved credentials. The saved password of the default credentials is used for sessions in shared files only if you [trust the file](./shared-sessions#trusted-and-untrusted-files); otherwise LinTerm asks for the password there.
