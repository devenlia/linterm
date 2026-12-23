/**
 * Kleiner SSH-Testserver (nur für automatische Tests).
 * Bietet: Passwort-, Schlüssel- und 2FA-Anmeldung, eine einfache Shell und SFTP auf ein Temp-Verzeichnis.
 */
import { promises as fs, constants as fsc } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, posix } from 'node:path'
import { Server, utils, type AuthenticationType, type Connection, type ParsedKey, type SFTPWrapper, type Attributes } from 'ssh2'

import { genKey } from './keys'

const { STATUS_CODE } = utils.sftp

export interface TestServerOptions {
  root: string
  username?: string
  password?: string
  /** Öffentlicher Schlüssel (OpenSSH-Format), der akzeptiert wird */
  authorizedKey?: string
  /** Nach dem Passwort zusätzlich einen 2FA-Code verlangen */
  otp?: string
  hostKey?: string
  /** SFTP-Pfade sind echte Pfade (innerhalb von `root`) statt relativ zu `root` – nötig für die sudo-Nachbildung */
  realPaths?: boolean
  /** Echte Pfade, in denen SFTP „Keine Berechtigung“ meldet */
  protectedPaths?: string[]
  /** sudo nachbilden: Passwort, oder null = sudo ohne Passwort (NOPASSWD) */
  sudoPassword?: string | null
  /**
   * Befehle wirklich ausführen (für Aktionen): mit dieser Login-Shell (Standard: sh),
   * TMPDIR = root, und einem nachgebildeten `sudo` im PATH (Passwort wie `sudoPassword`).
   */
  realExec?: { shell?: string[] }
  /** Texts of the emulated shell, for example for the screenshots of the documentation; `outputs` by command line */
  shell?: { welcome: string; prompt: string; outputs: Record<string, string> }
}

/** Nachgebildetes sudo: Prompt (-p) ausgeben, Passwort von der Eingabe lesen (3 Versuche), dann ausführen. */
const FAKE_SUDO = `#!/bin/sh
prompt='[sudo] password: '
while [ $# -gt 0 ]; do
  case "$1" in
    -p) prompt="$2"; shift 2 ;;
    --) shift; break ;;
    -*) shift ;;
    *) break ;;
  esac
done
if [ "$FAKE_SUDO_MODE" = password ]; then
  n=0
  while :; do
    printf '%s' "$prompt"
    IFS= read -r pw || exit 1
    [ "$pw" = "$FAKE_SUDO_PASSWORD" ] && break
    n=$((n + 1))
    echo "Sorry, try again."
    if [ $n -ge 3 ]; then echo "sudo: 3 incorrect password attempts"; exit 1; fi
  done
fi
FAKE_SUDO_ACTIVE=1 exec "$@"
`

export interface TestServer {
  port: number
  hostKey: string
  close(): Promise<void>
  /** Trennt alle Verbindungen hart (simuliert Netzabbruch). */
  dropAll(): void
  connections(): number
}

export function generateHostKey(): string {
  return genKey().private
}

export async function startTestServer(opts: TestServerOptions): Promise<TestServer> {
  const hostKey = opts.hostKey ?? generateHostKey()
  const username = opts.username ?? 'tester'
  const clients = new Set<Connection>()
  let execCount = 0
  const authKey = opts.authorizedKey ? (utils.parseKey(opts.authorizedKey) as ParsedKey) : null
  let fakeBin: string | null = null
  if (opts.realExec) {
    fakeBin = await fs.mkdtemp(join(opts.root, '..', 'fakebin-'))
    await fs.writeFile(join(fakeBin, 'sudo'), FAKE_SUDO, { mode: 0o755 })
  }

  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    let passwordOk = false

    const allowed: AuthenticationType[] = []
    if (opts.password !== undefined) allowed.push('password')
    if (authKey) allowed.push('publickey')
    if (opts.otp) allowed.push('keyboard-interactive')
    client.on('authentication', (ctx) => {
      if (ctx.username !== username) return ctx.reject(allowed)
      if (ctx.method === 'password' && opts.password !== undefined) {
        if (ctx.password !== opts.password) return ctx.reject(allowed)
        if (opts.otp) {
          passwordOk = true
          return ctx.reject(['keyboard-interactive'], true)
        }
        return ctx.accept()
      }
      if (ctx.method === 'keyboard-interactive' && opts.otp && passwordOk) {
        return ctx.prompt([{ prompt: 'Verification code: ', echo: true }], (answers) => {
          if (answers[0] === opts.otp) ctx.accept()
          else ctx.reject(['keyboard-interactive'], true)
        })
      }
      if (ctx.method === 'publickey' && authKey) {
        const pub = authKey.getPublicSSH()
        if (ctx.key.algo !== authKey.type || !ctx.key.data.equals(pub)) return ctx.reject(allowed)
        if (ctx.signature && ctx.blob) {
          return authKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo) ? ctx.accept() : ctx.reject(allowed)
        }
        return ctx.accept()
      }
      return ctx.reject(allowed)
    })

    client.on('ready', () => {
      client.on('session', (acceptSession) => {
        const session = acceptSession()
        let cols = 80
        let rows = 24
        let pty = false
        session.on('pty', (accept, _reject, info) => {
          cols = info.cols
          rows = info.rows
          pty = true
          accept?.()
        })
        session.on('window-change', (accept, _reject, info) => {
          cols = info.cols
          rows = info.rows
          accept?.()
        })
        session.on('shell', (accept) => {
          const stream = accept()
          let line = ''
          // `sudo <cmd>` asks for a password without echo (the sudo password, else the login password)
          let sudoCmd: string | null = null
          let sudoTries = 0
          const sudoPrompt = '[sudo] password for tester: '
          const prompt = opts.shell?.prompt ?? '$ '
          stream.write(`${opts.shell?.welcome ?? 'Welcome to the test server'}\r\n${prompt}`)
          stream.on('data', (chunk: Buffer) => {
            for (const ch of chunk.toString('utf8')) {
              if (ch === '\r' && sudoCmd !== null) {
                const entered = line
                line = ''
                if (entered === (opts.sudoPassword ?? opts.password)) {
                  stream.write(`\r\nsudo ok: ${sudoCmd}\r\n$ `)
                  sudoCmd = null
                } else if (++sudoTries >= 3) {
                  stream.write('\r\nsudo: 3 incorrect password attempts\r\n$ ')
                  sudoCmd = null
                } else {
                  stream.write(`\r\nSorry, try again.\r\n${sudoPrompt}`)
                }
              } else if (sudoCmd !== null) {
                if (ch !== '\x7f') line += ch
              } else if (ch === '\r') {
                const cmd = line.trim()
                line = ''
                if (cmd.startsWith('sudo ')) {
                  sudoCmd = cmd.slice(5)
                  sudoTries = 0
                  stream.write(`\r\n${sudoPrompt}`)
                  continue
                }
                if (cmd === 'exit') {
                  stream.write('\r\nlogout\r\n')
                  stream.exit(0)
                  stream.end()
                  return
                }
                if (cmd === 'clear') {
                  stream.write('\x1b[H\x1b[2J\x1b[3J$ ')
                  continue
                }
                let out = ''
                if (opts.shell && cmd in opts.shell.outputs) out = opts.shell.outputs[cmd]!.replaceAll('\n', '\r\n')
                else if (cmd === 'size') out = `${cols}x${rows}`
                else if (cmd.startsWith('echo ')) out = cmd.slice(5)
                else if (cmd === 'pwd') out = '/'
                else if (cmd.startsWith('cd ')) out = ''
                else if (cmd) out = `ausgeführt: ${cmd}`
                stream.write(`\r\n${out ? out + '\r\n' : ''}${prompt}`)
              } else if (ch === '\x7f') {
                if (line) {
                  line = line.slice(0, -1)
                  stream.write('\b \b')
                }
              } else {
                line += ch
                stream.write(ch)
              }
            }
          })
        })
        session.on('sftp', (accept) => serveSftp(accept(), opts))
        // Befehle: liefert Linux-artige /proc-Daten für die Auslastungsanzeige
        session.on('exec', (accept, _reject, info) => {
          const stream = accept()
          const SUDO = "sudo -S -p '' "
          if (opts.sudoPassword !== undefined && info.command.startsWith(SUDO)) {
            emulateSudo(stream, info.command.slice(SUDO.length), opts.sudoPassword, opts.root)
            return
          }
          if (opts.realExec && fakeBin) {
            realExec(stream, info.command, opts, fakeBin, pty)
            return
          }
          if (info.command.includes('/proc/stat')) {
            execCount++
            const n = execCount
            stream.write(
              [
                `cpu  ${1000 + n * 300} 0 100 ${8000 + n * 700} 50 0 0 0 0 0`,
                '@@',
                'MemTotal:        4000000 kB\nMemAvailable:    1000000 kB\nSwapTotal:       0 kB\nSwapFree:        0 kB',
                '@@',
                '/dev/sda1        100000000 40000000 60000000      40% /',
                '@@',
                '0.52 0.40 0.31 1/234 5678',
                '@@',
                '93784.12 180000.00',
                '@@',
                `  eth0: ${5000 + n * 3000} 10 0 0 0 0 0 0 ${2000 + n * 600} 10 0 0 0 0 0 0`,
                '@@',
                '4\n'
              ].join('\n')
            )
            stream.exit(0)
          } else {
            stream.stderr.write('unbekannter Befehl\n')
            stream.exit(127)
          }
          stream.end()
        })
      })
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port

  return {
    port,
    hostKey,
    connections: () => clients.size,
    dropAll() {
      for (const c of clients) {
        // Socket hart schließen
        ;(c as unknown as { _sock?: { destroy(): void } })._sock?.destroy()
      }
    },
    close() {
      for (const c of clients) c.end()
      return new Promise((resolve) => server.close(() => resolve()))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Minimaler SFTP-Server                                               */
/* ------------------------------------------------------------------ */

type Handle = { kind: 'file'; fd: fs.FileHandle } | { kind: 'dir'; path: string; done: boolean }

function toAttrs(st: import('node:fs').Stats): Attributes {
  return {
    mode: st.mode,
    uid: st.uid,
    gid: st.gid,
    size: st.size,
    atime: Math.floor(st.atimeMs / 1000),
    mtime: Math.floor(st.mtimeMs / 1000)
  }
}

/**
 * sudo nachbilden: erste Zeile der Standardeingabe ist das Passwort (wie `sudo -S`),
 * danach wird der Befehl wirklich ausgeführt. Bei NOPASSWD bekommt der Befehl die
 * komplette Standardeingabe – liest er sie, landet das Passwort darin (genau das darf nie passieren).
 */
function emulateSudo(stream: import('ssh2').ServerChannel, cmd: string, password: string | null, cwd: string): void {
  let input = Buffer.alloc(0)
  stream.on('data', (d: Buffer) => (input = Buffer.concat([input, d])))
  stream.on('end', () => {
    let rest = input
    if (password !== null) {
      const nl = input.indexOf(10)
      const line = (nl === -1 ? input : input.subarray(0, nl)).toString('utf8')
      rest = nl === -1 ? Buffer.alloc(0) : input.subarray(nl + 1)
      if (line !== password) {
        stream.stderr.write('Sorry, try again.\nsudo: 1 incorrect password attempt\n')
        stream.exit(1)
        stream.end()
        return
      }
    }
    const child = spawn('sh', ['-c', cmd], { cwd })
    child.stdout.on('data', (d: Buffer) => stream.write(d))
    child.stderr.on('data', (d: Buffer) => stream.stderr.write(d))
    child.on('close', (code) => {
      stream.exit(code ?? 1)
      stream.end()
    })
    child.stdin.on('error', () => undefined) // Befehl liest keine Eingabe → egal
    child.stdin.end(rest)
  })
}

/** Befehl wirklich ausführen (Login-Shell -c Befehl), Ein-/Ausgabe über den Kanal. */
function realExec(stream: import('ssh2').ServerChannel, command: string, opts: TestServerOptions, fakeBin: string, pty: boolean): void {
  const [shell, ...shellArgs] = opts.realExec?.shell ?? ['sh']
  const child = spawn(shell!, [...shellArgs, '-c', command], {
    cwd: opts.root,
    // Eigene Prozessgruppe: Signale gehen wie bei einem PTY an alle Prozesse des Befehls
    detached: true,
    env: {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      TMPDIR: opts.root,
      FAKE_SUDO_MODE: opts.sudoPassword === undefined || opts.sudoPassword === null ? 'nopasswd' : 'password',
      FAKE_SUDO_PASSWORD: opts.sudoPassword ?? ''
    }
  })
  const killGroup = (sig: NodeJS.Signals): void => {
    try {
      process.kill(-child.pid!, sig)
    } catch {
      /* schon beendet */
    }
  }
  child.stdout.on('data', (d: Buffer) => stream.write(d))
  // Im Terminal (PTY) landen Ausgabe und Fehlerausgabe im selben Strom
  child.stderr.on('data', (d: Buffer) => (pty ? stream.write(d) : stream.stderr.write(d)))
  child.stdin.on('error', () => undefined)
  stream.on('data', (d: Buffer) => {
    // Strg+C im Terminal → SIGINT (wie ein echtes PTY)
    if (pty && d.includes(3)) killGroup('SIGINT')
    else child.stdin.write(d)
  })
  stream.on('end', () => child.stdin.end())
  // Kanal geschlossen (Tab zu) → SIGHUP wie bei einem echten PTY
  stream.on('close', () => {
    if (child.exitCode === null && child.signalCode === null) killGroup('SIGHUP')
  })
  child.on('close', (code, signal) => {
    try {
      if (signal) stream.exit(signal.replace(/^SIG/, ''), false, '')
      else stream.exit(code ?? 1)
      stream.end()
    } catch {
      /* Kanal schon zu */
    }
  })
}

function serveSftp(sftp: SFTPWrapper, opts: TestServerOptions): void {
  const root = opts.root
  const handles = new Map<number, Handle>()
  let nextHandle = 1
  const real = (p: string): string => {
    if (!opts.realPaths) return join(root, posix.normalize('/' + p))
    const n = posix.normalize(p.startsWith('/') ? p : posix.join(root, p))
    return n === root || n.startsWith(root + '/') ? n : join(root, '__outside__')
  }
  /** Liegt der Pfad IN einem geschützten Ordner (bzw. ist er der Ordner selbst, wenn `self`)? */
  const denied = (realPath: string, self = false): boolean =>
    (opts.protectedPaths ?? []).some((pp) => (self && realPath === pp) || realPath.startsWith(pp + '/'))
  const deny = (reqid: number): void => {
    sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED)
  }
  const makeHandle = (h: Handle): Buffer => {
    const id = nextHandle++
    handles.set(id, h)
    const b = Buffer.alloc(4)
    b.writeUInt32BE(id)
    return b
  }
  sftp.on('close', () => {
    for (const h of handles.values()) if (h.kind === 'file') h.fd.close().catch(() => undefined)
    handles.clear()
  })
  const getHandle = (b: Buffer): Handle | undefined => (b.length === 4 ? handles.get(b.readUInt32BE(0)) : undefined)
  const fail = (reqid: number, err: unknown): void => {
    const code = (err as NodeJS.ErrnoException).code
    sftp.status(
      reqid,
      code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : code === 'EACCES' || code === 'EPERM' ? STATUS_CODE.PERMISSION_DENIED : STATUS_CODE.FAILURE
    )
  }

  sftp.on('REALPATH', (reqid, path) => {
    const norm = opts.realPaths
      ? path === '.' || path === ''
        ? root
        : posix.normalize(path)
      : posix.normalize(path === '.' || path === '' ? '/' : '/' + path)
    sftp.name(reqid, [{ filename: norm, longname: norm, attrs: {} as Attributes }])
  })
  sftp.on('STAT', async (reqid, path) => {
    if (denied(real(path), false)) return deny(reqid)
    try {
      sftp.attrs(reqid, toAttrs(await fs.stat(real(path))))
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('LSTAT', async (reqid, path) => {
    if (denied(real(path), false)) return deny(reqid)
    try {
      sftp.attrs(reqid, toAttrs(await fs.lstat(real(path))))
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('FSTAT', async (reqid, handle) => {
    const h = getHandle(handle)
    if (!h || h.kind !== 'file') return sftp.status(reqid, STATUS_CODE.FAILURE)
    sftp.attrs(reqid, toAttrs(await h.fd.stat()))
  })
  // Permissions and times are applied; the owner is accepted without effect
  sftp.on('SETSTAT', async (reqid, path, attrs) => {
    if (denied(real(path), false)) return deny(reqid)
    try {
      if (attrs.mode !== undefined) await fs.chmod(real(path), attrs.mode & 0o7777)
      if (attrs.mtime !== undefined) await fs.utimes(real(path), attrs.atime ?? attrs.mtime, attrs.mtime)
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('FSETSTAT', async (reqid, handle, attrs) => {
    const h = getHandle(handle)
    if (!h || h.kind !== 'file') return sftp.status(reqid, STATUS_CODE.FAILURE)
    try {
      if (attrs.mode !== undefined) await h.fd.chmod(attrs.mode & 0o7777)
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('OPENDIR', async (reqid, path) => {
    if (denied(real(path), true)) return deny(reqid)
    try {
      const st = await fs.stat(real(path))
      if (!st.isDirectory()) return sftp.status(reqid, STATUS_CODE.FAILURE)
      sftp.handle(reqid, makeHandle({ kind: 'dir', path: real(path), done: false }))
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('READDIR', async (reqid, handle) => {
    const h = getHandle(handle)
    if (!h || h.kind !== 'dir') return sftp.status(reqid, STATUS_CODE.FAILURE)
    if (h.done) return sftp.status(reqid, STATUS_CODE.EOF)
    h.done = true
    const names = await fs.readdir(h.path)
    const found = await Promise.all(
      names.map(async (filename) => {
        // Removed or renamed since the folder was read
        const st = await fs.lstat(join(h.path, filename)).catch(() => null)
        return st && { filename, longname: filename, attrs: toAttrs(st) }
      })
    )
    const list = found.filter((e) => e !== null)
    if (list.length === 0) return sftp.status(reqid, STATUS_CODE.EOF)
    sftp.name(reqid, list)
  })
  sftp.on('OPEN', async (reqid, filename, flags) => {
    if (denied(real(filename))) return deny(reqid)
    const str = utils.sftp.flagsToString(flags) ?? 'r'
    const nodeFlags = str.replace(/^x(.)/, '$1x')
    try {
      const fd = await fs.open(real(filename), nodeFlags, 0o644)
      sftp.handle(reqid, makeHandle({ kind: 'file', fd }))
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('READ', async (reqid, handle, offset, len) => {
    const h = getHandle(handle)
    if (!h || h.kind !== 'file') return sftp.status(reqid, STATUS_CODE.FAILURE)
    const buf = Buffer.alloc(len)
    const { bytesRead } = await h.fd.read(buf, 0, len, offset)
    if (bytesRead === 0) return sftp.status(reqid, STATUS_CODE.EOF)
    sftp.data(reqid, buf.subarray(0, bytesRead))
  })
  sftp.on('WRITE', async (reqid, handle, offset, data) => {
    const h = getHandle(handle)
    if (!h || h.kind !== 'file') return sftp.status(reqid, STATUS_CODE.FAILURE)
    await h.fd.write(data, 0, data.length, offset)
    sftp.status(reqid, STATUS_CODE.OK)
  })
  sftp.on('CLOSE', async (reqid, handle) => {
    const h = getHandle(handle)
    if (!h) return sftp.status(reqid, STATUS_CODE.FAILURE)
    handles.delete(handle.readUInt32BE(0))
    if (h.kind === 'file') await h.fd.close()
    sftp.status(reqid, STATUS_CODE.OK)
  })
  sftp.on('MKDIR', async (reqid, path) => {
    if (denied(real(path), false)) return deny(reqid)
    try {
      await fs.mkdir(real(path))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('RMDIR', async (reqid, path) => {
    if (denied(real(path), true)) return deny(reqid)
    try {
      await fs.rmdir(real(path))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('REMOVE', async (reqid, path) => {
    if (denied(real(path), false)) return deny(reqid)
    try {
      await fs.unlink(real(path))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (e) {
      fail(reqid, e)
    }
  })
  sftp.on('RENAME', async (reqid, from, to) => {
    if (denied(real(from)) || denied(real(to))) return deny(reqid)
    try {
      await fs.access(real(to), fsc.F_OK).then(
        () => {
          throw Object.assign(new Error('exists'), { code: 'EEXIST' })
        },
        () => undefined
      )
      await fs.rename(real(from), real(to))
      sftp.status(reqid, STATUS_CODE.OK)
    } catch (e) {
      fail(reqid, e)
    }
  })
}
