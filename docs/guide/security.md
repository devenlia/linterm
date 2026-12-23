# Passwords and security

## Master password

Passwords, key passphrases, sudo passwords, the passwords of [saved credentials](./credentials) and secret action values can only be saved after a master password is set (**Settings › Security › Saved passwords**).

![Setting the master password](../screenshots/master-password-setup.png)

- A random data key encrypts every saved value with AES-256-GCM.
- The data key is encrypted with a key derived from the master password (scrypt, about 128 MiB of memory) and, where available, additionally with the system keyring (GNOME Keyring, KWallet, macOS Keychain or Windows DPAPI).
- The master password is requested when LinTerm starts, if passwords are saved, and is never stored. Select **Later** to continue without unlocking; it is then requested when a saved password is first used. To always be asked only then, turn off **Request master password at startup**.
- Saved passwords can be locked manually (**Lock saved passwords** in the sidebar menu) or automatically after a set time without use (**Lock automatically**).

![Saved passwords in the settings](../screenshots/master-password-settings.png)

::: warning Forgotten master password
A forgotten master password cannot be recovered. The saved passwords can only be deleted; sessions, actions and settings are kept.
:::

Passwords saved by version 1.1 and earlier, which were protected by the keyring only, are encrypted with the master password when it is set.

## Where passwords are used

Saved passwords never leave the main process of LinTerm, which handles connections. The user interface runs sandboxed and without access to the file system. Release builds turn off the Electron options that would let other programs run their own code as LinTerm (for example `ELECTRON_RUN_AS_NODE` on Linux and macOS, `NODE_OPTIONS` and the debugger).

The exception is RDP: IronRDP performs the login in the user interface, so the RDP password and a two-factor token are passed there for the connection. They are not stored there. VNC passwords stay in the main process, which performs the login.

## Host keys and certificates

SSH host keys and RDP certificates are confirmed on first contact and verified on every later connection. LinTerm never accepts a changed key or certificate without asking. See [Host keys](./ssh#host-keys) and [Certificates](./rdp#certificates).

## Unencrypted connections

[VNC](./vnc), [Telnet](./telnet) and raw TCP connections are not encrypted, because the protocols do not provide it or LinTerm does not support the encrypted variant. LinTerm shows **Unencrypted** in the session editor and in the status bar of these connections. Use them in trusted networks or over a VPN only.

## Commands on this computer

Commands of imported sessions and of untrusted shared files are shown before they run on your computer. See [Commands from other people](./command#commands-from-other-people).

## Privacy

- No account, no cloud and no telemetry. LinTerm only connects to the hosts you open.
- The only other connection is the optional update check, which asks GitHub for the latest release. It is off until you agree at the first start. See [Updates](./installation#updates).
- Logs are written only to your computer and are never sent anywhere. See [Logs](./logs).

## Reporting vulnerabilities

Report security issues privately as described in [SECURITY.md](https://github.com/devenlia/linterm/blob/main/SECURITY.md), not in a public issue.
