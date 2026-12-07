import { MarkerFilter, randomTag } from '@shared/actions'
import { editorCommand } from '@shared/editor'
import type { Result } from '@shared/types'
import { t } from '@shared/i18n'
import type { ExecInTerminalOptions } from './SshManager'

/** What the terminal editor needs from the SSH layer (replaceable in tests). */
export interface TerminalEditorDeps {
  ssh: {
    execInTerminal(connId: string, paneId: string, cols: number, rows: number, command: string, opts: ExecInTerminalOptions): Promise<Result>
    write(paneId: string, data: string): void
  }
  /** Editor command from the settings */
  editor(): string
  /** sudo password of the file browser's sudo mode for this connection (memory only) */
  sudoPassword(connId: string): string | undefined
  onExit(paneId: string, code: number | null, signal?: string): void
}

export interface OpenEditorRequest {
  connId: string
  paneId: string
  path: string
  sudo: boolean
  cols: number
  rows: number
}

/**
 * Opens a remote file in a terminal editor (nano, vim, …) on a new channel with PTY of an
 * existing SSH connection. In sudo mode the editor runs through sudo; LinTerm answers the
 * first password prompt with the password of the sudo mode, so it never appears on screen.
 */
export class TerminalEditor {
  constructor(private readonly deps: TerminalEditorDeps) {}

  async open(req: OpenEditorRequest): Promise<Result> {
    const { connId, paneId } = req
    let marker: string | null = null
    let password: string | undefined
    if (req.sudo) {
      password = this.deps.sudoPassword(connId)
      if (password === undefined) return { ok: false, error: t('sudo mode is not active for this connection.') }
      marker = `[[linterm-sudo:${randomTag()}]]`
    }
    let command: string
    try {
      command = editorCommand(this.deps.editor(), req.path, marker)
    } catch {
      return { ok: false, error: t('The editor command is invalid. Enter another command in the settings.') }
    }

    let filter: MarkerFilter | null = null
    let prompts = 0
    return this.deps.ssh.execInTerminal(connId, paneId, req.cols, req.rows, command, {
      intercept: (data, emit) => {
        if (marker === null) return emit(data)
        filter ??= new MarkerFilter(
          {
            [marker]: () => {
              prompts++
              // First prompt: answer with the password of the sudo mode. Later prompts mean
              // that it was not accepted; the user can then type a password in the terminal.
              if (prompts === 1 && password !== undefined) this.deps.ssh.write(paneId, password + '\n')
              else emit(`${t('[sudo] password:')} `)
            }
          },
          emit
        )
        filter.push(data)
      },
      onExit: (code, signal) => {
        filter?.flush()
        this.deps.onExit(paneId, code, signal)
      }
    })
  }
}
