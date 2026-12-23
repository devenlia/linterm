# Screens over VNC

VNC shows the screen of another computer in a tab, for example of a Mac, a Linux desktop or a KVM switch. No other program is needed. LinTerm uses [noVNC](https://github.com/novnc/noVNC) for the display.

![Desktop of a Linux computer over VNC](../screenshots/vnc.png)

::: warning Unencrypted
LinTerm does not encrypt VNC connections. The screen content and the input can be read in the network. Use VNC in trusted networks or over a VPN only. For Windows computers, use [RDP](./rdp).
:::

## Session options

Select **+ › New session …** and the connection type **VNC (screen)**. The default port is 5900. Display 1 of a server uses port 5901, display 2 port 5902.

| Option | Description |
|---|---|
| Username | Only for Macs: the name of the macOS account. Leave empty for a VNC password. |
| Password | Optional. Saved encrypted with the [master password](./security). Leave empty to be asked when connecting. |
| View only | Mouse and keyboard input is not sent. |
| Share clipboard | Text copied on one computer can be pasted on the other one. Characters outside of Latin-1 can be lost, depending on the server. |

The screen is scaled to the size of the tab. Files cannot be transferred.

**Ctrl+Alt+Del**: use the button in the top bar.

## Supported servers

LinTerm supports servers that require no login, a VNC password or a macOS account:

- **macOS**: turn on **Screen Sharing** or **Remote Management** in the system settings of the Mac. Connect with the macOS account, or allow a VNC password there.
- **TigerVNC, TightVNC, x11vnc**: use the login method with a VNC password (`VncAuth`). Methods with TLS or a user account of the server are not supported.
- **RealVNC**: set the authentication to a VNC password and allow unencrypted connections.

Virtual machines in Proxmox VE offer VNC to other programs only if it is turned on in the configuration of the machine.

A VNC password has at most eight characters; the servers ignore the rest.
