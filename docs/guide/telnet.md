# Telnet and raw TCP

Telnet connects to devices that do not support SSH, for example old switches, terminal servers and appliances.

::: warning Unencrypted
Telnet and raw TCP connections are not encrypted. Other devices in the network can read everything that is sent, including passwords. Use them in trusted networks only, and use [SSH](./ssh) where the device supports it. LinTerm shows **Unencrypted** in the status bar of these connections.
:::

## Create a session

Select **+ › New session …** and the connection type **Telnet or raw TCP**. The default port is 23.

![Session editor for a Telnet session](../screenshots/telnet-editor.png)

The device asks for the username and password in the terminal. LinTerm does not save them.

If the connection ends, the output stays in the tab. Press Enter to reconnect.

## Raw TCP connection

**Raw TCP connection** sends and receives the data unchanged, without the Telnet protocol. Use it for console servers and other services that expect plain text, for example the serial port of a device on port 4001 of a console server.

## Keyboard and pasting

The options under **Keyboard and pasting** set what the Enter and Backspace keys send, a pause after each pasted line, and local echo. They have the same meaning as for [serial ports](./serial#settings-of-a-port).

## Limits

The file browser, the server load in the status bar and [actions](./actions) are not available for Telnet sessions.
