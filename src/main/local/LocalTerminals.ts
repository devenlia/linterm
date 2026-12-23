import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { IPty } from 'node-pty'
import type { Result } from '@shared/types'
import { splitCommand } from '@shared/commandLine'
import { t } from '@shared/i18n'
import { expandHome, findProgram } from './findProgram'
import { detectShells, type ShellCommand } from './shells'

/** Standard-Shell des Benutzers ermitteln. */
export function defaultShell(): ShellCommand {
  if (process.platform === 'win32') {
    return { file: process.env.COMSPEC && /pwsh|powershell/i.test(process.env.COMSPEC) ? process.env.COMSPEC : 'powershell.exe', args: ['-NoLogo'] }
  }
  const candidates = [process.env.SHELL, '/bin/bash', '/bin/zsh', '/bin/sh']
  const file = candidates.find((c): c is string => !!c && existsSync(c)) ?? '/bin/sh'
  // Login-Shell, damit ~/.profile bzw. ~/.zprofile geladen werden (wie bei Terminal.app)
  return { file, args: process.platform === 'darwin' ? ['-l'] : [] }
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

interface Local {
  pty: IPty
  buffer: string
  scheduled: boolean
}

/** Lokale Terminals (Shells auf diesem Rechner). */
export class LocalTerminals {
  private readonly ptys = new Map<string, Local>()

  constructor(
    private readonly events: {
      data(paneId: string, data: string): void
      exit(paneId: string): void
    }
  ) {}

  has(paneId: string): boolean {
    return this.ptys.has(paneId)
  }

  /** `shellId`: one of the detected shells (see shells.ts); empty for the default shell of the user. */
  async spawn(paneId: string, cols: number, rows: number, shellId = ''): Promise<Result> {
    if (this.ptys.has(paneId)) return { ok: true, value: undefined }
    try {
      let command = defaultShell()
      if (shellId) {
        // Only shells found on this computer are started, never a path chosen by the renderer.
        const found = (await detectShells()).find((d) => d.shell.id === shellId)
        if (!found) return { ok: false, error: t('The shell “{name}” is not available on this computer. Select another shell in the settings.', { name: shellId }) }
        command = found.command
      }
      await this.start(paneId, cols, rows, command, homedir())
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: t('The local terminal could not be started: {msg}', { msg: (err as Error).message }) }
    }
  }

  /** Starts the command of a session directly, without a shell in between. */
  async spawnCommand(paneId: string, cols: number, rows: number, commandLine: string, dir: string): Promise<Result> {
    const command = splitCommand(commandLine)
    if (!command.ok) return { ok: false, error: command.error === 'quote' ? t('A quotation mark in the command is not closed.') : t('Enter a command.') }
    const [name, ...args] = command.argv as [string, ...string[]]
    const file = await findProgram(name)
    if (!file) return { ok: false, error: t('The program “{name}” was not found on this computer.', { name }) }
    if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(file)) {
      return { ok: false, error: t('“{name}” is a batch file. Start it with “cmd /c”.', { name }) }
    }
    const cwd = dir ? expandHome(dir) : homedir()
    if (!isAbsolute(cwd) || !(await isFolder(cwd))) return { ok: false, error: t('The start directory “{dir}” does not exist on this computer.', { dir }) }
    try {
      await this.start(paneId, cols, rows, { file, args }, cwd)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: t('The command could not be started: {msg}', { msg: (err as Error).message }) }
    }
  }

  private async start(paneId: string, cols: number, rows: number, { file, args }: ShellCommand, cwd: string): Promise<void> {
    if (this.ptys.has(paneId)) return
    // Erst bei Bedarf laden: ein Fehler im nativen Modul darf den Rest der App nicht stören.
    const pty = await import('node-pty')
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      // Electron-interne Variablen nicht an die Shell weitergeben
      if (v !== undefined && !k.startsWith('ELECTRON_') && k !== 'CHROME_DESKTOP' && k !== 'GOOGLE_API_KEY') env[k] = v
    }
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'
    env.TERM_PROGRAM = 'LinTerm'
    const proc = pty.spawn(file, args, {
      name: 'xterm-256color',
      cols: clamp(cols, 80),
      rows: clamp(rows, 24),
      cwd,
      env
    })
    const local: Local = { pty: proc, buffer: '', scheduled: false }
    this.ptys.set(paneId, local)
    const decoder = new StringDecoder('utf8')
    proc.onData((d) => this.push(paneId, local, typeof d === 'string' ? d : decoder.write(d)))
    proc.onExit(() => {
      if (this.ptys.get(paneId) !== local) return
      this.ptys.delete(paneId)
      // ausstehende Ausgabe zuerst zustellen
      setImmediate(() => this.events.exit(paneId))
    })
  }

  private push(paneId: string, local: Local, data: string): void {
    if (!data) return
    local.buffer += data
    if (local.scheduled) return
    local.scheduled = true
    setImmediate(() => {
      local.scheduled = false
      const chunk = local.buffer
      local.buffer = ''
      if (chunk) this.events.data(paneId, chunk)
    })
  }

  write(paneId: string, data: string): void {
    this.ptys.get(paneId)?.pty.write(data)
  }

  resize(paneId: string, cols: number, rows: number): void {
    const local = this.ptys.get(paneId)
    if (!local) return
    try {
      local.pty.resize(clamp(cols, 80), clamp(rows, 24))
    } catch {
      /* Prozess beendet sich gerade */
    }
  }

  close(paneId: string): void {
    const local = this.ptys.get(paneId)
    if (!local) return
    this.ptys.delete(paneId)
    try {
      local.pty.kill()
    } catch {
      /* schon beendet */
    }
  }

  closeAll(): void {
    for (const id of [...this.ptys.keys()]) this.close(id)
  }
}

function clamp(n: number, fallback: number): number {
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(Math.floor(n), 1000)
}
