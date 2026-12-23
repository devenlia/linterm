# Serial ports

A serial port connects LinTerm to the console of a switch, a router, a firewall or a microcontroller board. No other program is needed.

![Serial port of a USB adapter below the local terminal, with the connection in a tab](../screenshots/serial.png)

## Open a port

1. Plug in the USB adapter. It appears in the sidebar below **Local terminal** after a few seconds and disappears when it is unplugged.
2. Click the port. The first time, LinTerm asks for the [settings of the port](#settings-of-a-port). Most network devices use 9600 baud, 8 data bits, no parity and 1 stop bit, which is the default.
3. Press Enter if the terminal stays empty. Many devices only show a prompt then.

LinTerm remembers the settings for each device, also when the device gets another port name. The next click opens the port right away.

Only USB devices appear in the sidebar. All ports, including built-in ones, are listed under **+ › Serial port**. To hide the ports in the sidebar, right-click a port and select **Do not show serial ports here**, or turn off **Show serial ports in the sidebar** under **Settings › Terminal › Serial ports**.

While the sidebar shows serial ports, LinTerm reads the list of ports every two seconds. It only does so while its window is visible, and it does not open the ports.

## While connected

The status bar shows the settings of the port:

| Entry | Description |
|---|---|
| Speed, for example **9600 baud** | Changes the speed without closing the connection. |
| Data format, for example **8N1** | Opens all settings of the port. |
| **DTR**, **RTS** | Turns the control lines on or off, for example to reset a board. |
| **Send break** | Sends a break signal, for example to stop the boot loader of a switch. |

If the device is unplugged, the output stays in the tab. Plug the device in again and press Enter to reconnect.

A port can only be open once. If another program uses it, close that program first.

## Settings of a port

| Setting | Description |
|---|---|
| Speed (baud) | The speed set on the device. If the output is unreadable, the speed usually does not match. **Other speed** accepts any value the adapter supports. |
| Data bits, parity, stop bits | Shown in short form in the status bar, for example 8N1. |
| Flow control | None, RTS/CTS (hardware) or XON/XOFF (software). |
| Enter key sends | CR for most devices, otherwise LF or CR+LF. |
| Backspace key sends | DEL (127), or BS (^H) for older devices. |
| Pause after each pasted line | For devices that lose characters when long text is pasted, for example a configuration. |
| Show typed characters (local echo) | For devices that do not return the typed characters. |

## Save as a session

Right-click a port and select **Save as session …** to keep it in the [session tree](./sessions) with a name, a color and notes. In the session editor, select the type **Serial port**. **Other port …** accepts the name of a port that is not plugged in.

![Session editor for a serial port](../screenshots/serial-editor.png)

If a saved USB device gets another port name, LinTerm finds it by its USB ID and serial number. Some adapters have no serial number. If several of the same type are connected, verify in the status bar that the right port is open.

## Permissions on Linux

Serial ports belong to the group `dialout` on Debian and Ubuntu and to `uucp` on Arch Linux. If access is denied, the message contains the command that adds your user to the group. Log out and log in again afterwards.

## Logs

Serial connections opened from the sidebar are logged if session logs are turned on in the settings. Saved sessions can override this, see [Logs](./logs).

## Limits

The file browser, the server load in the status bar and [actions](./actions) are not available for serial ports.
