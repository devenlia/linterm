# Commands on this computer

A session of the type **Command on this computer** starts a program in a terminal tab. Use it for connections that have their own program, for example:

| Command | Purpose |
|---|---|
| `docker exec -it web sh` | Shell in a container |
| `kubectl exec -it web-0 -- sh` | Shell in a Kubernetes pod |
| `mosh alice@server.example.com` | Connection over an unstable network |

The program must be installed on your computer.

![Session editor for a command](../screenshots/command-editor.png)

## Command

- The program is started directly, without a shell. Put arguments with spaces in quotation marks.
- Pipes, variables and `&&` need a shell, for example `bash -c "docker ps | less"`, or `powershell -Command "…"` on Windows.
- **Start directory** is the folder in which the program starts. Leave it empty to use the home folder.

When the program ends, the output stays in the tab. Press Enter to start it again. On Windows, the output of the previous run is cleared then.

## Commands from other people

Commands of sessions that were [imported](./import-export) or come from an [untrusted shared file](./shared-sessions#trusted-and-untrusted-files) run with your rights on your computer. LinTerm shows such a command before it runs for the first time and again after a change. Select **Run** only if you know what the command does.

![Question before an imported command runs](../screenshots/command-prompt.png)
