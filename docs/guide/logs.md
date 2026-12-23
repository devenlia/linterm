# Logs

## Session logs

Session logs write the terminal output of SSH, Telnet and serial sessions and of [commands](./command) to files. They are off by default and are set up under **Settings › Logging › Session logs**.

- **Log all sessions** logs every SSH, Telnet, serial and command session. Each session can override this in its properties (**Session log**: log or do not log).
- **Log local terminals** also logs local terminals.
- **Folder**: by default the `session-logs` folder in the [user data folder](./installation#where-linterm-stores-its-data).
- **File name** with placeholders `{session}`, `{host}`, `{port}`, `{user}`, `{date}` and `{time}`. Use `/` to create subfolders.
- **Format**: plain text, without colors and control characters, or raw output. Plain text can add a time stamp to every line.
- **Maximum file size**: when it is reached, the log continues in a new file.

Only output is logged, never keyboard input. Passwords entered at prompts that do not display the input are therefore not included. Logs can still contain confidential data, for example file contents shown in the terminal. On Linux and macOS, log files are readable only by your user.

## Application logs

Application logs record what LinTerm does, for example connections, failed requests and errors. They help to find the cause of a problem. Set the **Log level** under **Settings › Logging › Application logs**, from off to debug.

- **Info** (default) records when connections start and end. The end of an SSH or RDP connection includes the reason (`server`, `lost`, `error`, `viewer` or `app`), the error code and the duration. Sleep, resume, screen lock and unlock are recorded with the number of open connections, if the operating system reports them.
- **Debug** also records the steps of establishing a connection with their timings, for example TCP, handshake, certificate and login.

Application logs are written only to this computer:

- They never contain passwords, passphrases, tokens or terminal output.
- They are kept in the `logs` folder of the user data folder, at most 10 MB (five files of 2 MB), readable only by your user.

### Redacted export

**Redacted export** saves a copy of the logs that can be passed on for analysis, for example attached to a bug report. Host names, IP addresses, usernames, session names, paths, URLs and key fingerprints are replaced with placeholders such as `<host-1>`, and unknown fields are removed. Review the file before you pass it on.
