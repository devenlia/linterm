import { posix } from 'node:path'
import type { Readable } from 'node:stream'
import type { RemoteEntry } from '@shared/types'
import { shellQuote, type ExecChannel } from '../ssh/SshManager'
import { t } from '@shared/i18n'

/**
 * Dateizugriff mit sudo über Befehle auf der bestehenden SSH-Verbindung
 * (SFTP selbst kennt kein sudo).
 *
 * Sicherheit:
 * - Das Passwort geht nur über die Standardeingabe an `sudo -S`, nie in die Befehlszeile.
 * - Kein Befehl liest selbst von der Standardeingabe – so kann das Passwort nie in einer Datei landen
 *   (auch nicht, wenn sudo gar kein Passwort verlangt).
 */

const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

export class SudoError extends Error {
  /** true when sudo rejected the password (not for other failures such as a lost connection) */
  constructor(
    message: string,
    readonly passwordRejected = false
  ) {
    super(message)
  }
}

const PASSWORD_REJECTED = /incorrect password|Sorry, try again/i

/**
 * Only absolute paths (or paths in the home folder) are passed to commands that run as root.
 * A relative path starting with `-` would otherwise be read as an option – `find` in particular
 * has no `--` to end its options.
 */
export function sudoPath(path: string): string {
  if (path === '~' || path.startsWith('/') || path.startsWith('~/')) return shellQuote(path)
  throw new SudoError(t('Invalid path.'))
}

const octal = (mode: number): string => (mode & 0o7777).toString(8).padStart(4, '0')

function sudoMessage(stderr: string, code: number | null): string {
  if (PASSWORD_REJECTED.test(stderr)) return t('Incorrect sudo password.')
  if (/not in the sudoers|is not allowed to/i.test(stderr)) return t('This user is not permitted to use sudo.')
  if (/command not found|sudo: not found/i.test(stderr) && /sudo/.test(stderr)) return t('sudo is not installed on the server.')
  // sudo-eigene Hinweise ("We trust you have received …") ausblenden
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/lecture|trust you have|Respect the privacy|Think before|great power|^#\d/i.test(l))
  return lines.at(-1) ?? t('The command failed with exit code {code}.', { code: String(code ?? '?') })
}

export class SudoFs {
  constructor(private readonly execStream: (connId: string, command: string) => Promise<ExecChannel>) {}

  /** Startet `sudo <cmd>`; liefert den Kanal und ein Promise auf das Ergebnis. */
  private async start(
    connId: string,
    password: string,
    cmd: string
  ): Promise<{ stdout: Readable; done: Promise<void> }> {
    // LC_ALL=C: feste, englische Ausgaben (z. B. „regular file“ statt „Normale Datei“) – über `env`,
    // damit sudo-Richtlinien das Setzen der Variable nicht verhindern
    const stream = await this.execStream(connId, `sudo -S -p '' env LC_ALL=C ${cmd}`)
    let stderr = ''
    stream.stderr.on('data', (d: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += d.toString('utf8')
    })
    const done = new Promise<void>((resolve, reject) => {
      // Exit-Code schreibt execStream sofort mit (er kann vor diesem Listener eintreffen)
      stream.on('close', () => (stream.exitCode === 0 ? resolve() : reject(new SudoError(sudoMessage(stderr, stream.exitCode), PASSWORD_REJECTED.test(stderr)))))
      stream.on('error', (e: Error) => reject(e))
    })
    stream.end(password + '\n')
    return { stdout: stream, done }
  }

  private async run(connId: string, password: string, cmd: string): Promise<Buffer> {
    const { stdout, done } = await this.start(connId, password, cmd)
    const chunks: Buffer[] = []
    let size = 0
    stdout.on('data', (d: Buffer) => {
      if (size < 32 * 1024 * 1024) chunks.push(d)
      size += d.length
    })
    await done
    return Buffer.concat(chunks)
  }

  /** Prüft das Passwort (ohne etwas zu ändern). */
  async validate(connId: string, password: string): Promise<void> {
    await this.run(connId, password, 'true')
  }

  async list(connId: string, password: string, path: string): Promise<RemoteEntry[]> {
    // %y Typ, %Y Typ des Ziels (bei Links), %s Größe, %T@ Änderungszeit, %m Rechte (oktal), %f Name; Trenner \0
    const out = await this.run(connId, password, `find ${sudoPath(path)} -mindepth 1 -maxdepth 1 -printf '%y\\t%Y\\t%s\\t%T@\\t%m\\t%f\\0'`)
    const entries: RemoteEntry[] = []
    for (const rec of out.toString('utf8').split('\0')) {
      if (!rec) continue
      const [type, target, size, mtime, perm, ...nameParts] = rec.split('\t')
      const name = nameParts.join('\t')
      if (!name || name === '.' || name === '..') continue
      const isLink = type === 'l'
      const isDir = (isLink ? target : type) === 'd'
      const mode = (isLink ? S_IFLNK : isDir ? S_IFDIR : S_IFREG) | (parseInt(perm ?? '0', 8) || 0)
      entries.push({
        name,
        path: posix.join(path, name),
        isDir,
        isLink,
        size: Number(size) || 0,
        mtime: Math.round((Number(mtime) || 0) * 1000),
        mode
      })
    }
    return entries
  }

  /** Infos zu einem Pfad (folgt Links); null, wenn er nicht existiert. */
  async stat(connId: string, password: string, path: string): Promise<{ isDir: boolean; isFile: boolean; size: number; mode: number; mtime: number } | null> {
    try {
      const out = (await this.run(connId, password, `stat -L -c '%F\t%s\t%a\t%Y' -- ${sudoPath(path)}`)).toString('utf8').trim()
      const [kind, size, perm, mtime] = out.split('\t')
      return { isDir: kind === 'directory', isFile: /regular/.test(kind ?? ''), size: Number(size) || 0, mode: parseInt(perm ?? '0', 8) || 0, mtime: (Number(mtime) || 0) * 1000 }
    } catch (err) {
      if (err instanceof SudoError && /No such file|kann nicht|cannot stat/i.test(err.message)) return null
      throw err
    }
  }

  async mkdir(connId: string, password: string, path: string, parents = false): Promise<void> {
    await this.run(connId, password, `mkdir ${parents ? '-p ' : ''}-- ${sudoPath(path)}`)
  }

  async rename(connId: string, password: string, from: string, to: string): Promise<void> {
    await this.run(connId, password, `mv -T -- ${sudoPath(from)} ${sudoPath(to)}`)
  }

  async remove(connId: string, password: string, paths: string[]): Promise<void> {
    await this.run(connId, password, `rm -rf -- ${paths.map(sudoPath).join(' ')}`)
  }

  async chmod(connId: string, password: string, path: string, mode: number): Promise<void> {
    await this.run(connId, password, `chmod ${octal(mode)} -- ${sudoPath(path)}`)
  }

  /** Folders and files get different permissions; symbolic links are not followed */
  async chmodRecursive(connId: string, password: string, path: string, files: number, folders: number): Promise<void> {
    await this.run(
      connId,
      password,
      `find ${sudoPath(path)} -depth '(' -type d -exec chmod ${octal(folders)} -- '{}' + ')' -o '(' ! -type l -exec chmod ${octal(files)} -- '{}' + ')'`
    )
  }

  async setTime(connId: string, password: string, path: string, mtime: number): Promise<void> {
    await this.run(connId, password, `touch -c -d @${Math.floor(mtime / 1000)} -- ${sudoPath(path)}`)
  }

  /** Datei als Datenstrom lesen. */
  async readStream(connId: string, password: string, path: string): Promise<{ stdout: Readable; done: Promise<void> }> {
    return this.start(connId, password, `cat -- ${sudoPath(path)}`)
  }

  /** Temporäre (mit Benutzerrechten hochgeladene) Datei an ihr Ziel kopieren. */
  async copyFrom(connId: string, password: string, tmp: string, target: string): Promise<void> {
    await this.run(connId, password, `cp -- ${sudoPath(tmp)} ${sudoPath(target)}`)
  }
}
