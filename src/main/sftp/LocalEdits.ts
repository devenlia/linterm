import { spawn } from 'node:child_process'
import { promises as fs, watch, type FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, extname, join } from 'node:path'
import { posix } from 'node:path'
import type { ConflictSide, LocalEditEvent } from '@shared/files'
import { t } from '@shared/i18n'
import type { Result } from '@shared/types'
import { localChild } from './SftpService'

/**
 * Remote files opened in a program on this computer. A private copy is watched and uploaded whenever the
 * program saves it. The file itself is never opened by the system: a script or program from the server must
 * not start just because it was double-clicked. Only the editor starts, with the copy as its argument.
 */

export interface EditorCommand {
  file: string
  args: string[]
}

const SAVE_DELAY_MS = 400

interface Edit {
  connId: string
  remote: string
  dir: string
  local: string
  watcher: FSWatcher
  timer: NodeJS.Timeout | null
  /** State of the copy that is known to be on the server */
  saved: string
  /** State of the file on the server after the last transfer */
  remoteState: ConflictSide | null
  uploading: Promise<void> | null
  /** The last change could not be uploaded */
  failed: boolean
}

interface Deps {
  fetch(connId: string, remote: string, local: string): Promise<void>
  store(connId: string, local: string, remote: string): Promise<void>
  state(connId: string, remote: string): Promise<ConflictSide | null>
  /** The file was changed on the server in the meantime: overwrite it? */
  confirmOverwrite(name: string): Promise<boolean>
  editor(): Promise<EditorCommand>
  onEvent(e: LocalEditEvent): void
  launch?(command: EditorCommand, path: string): Promise<void>
}

const sameState = (a: ConflictSide | null, b: ConflictSide | null): boolean => a?.size === b?.size && a?.mtime === b?.mtime

/** Size and time are enough to notice a save; null while an editor is replacing the file */
async function localState(path: string): Promise<string | null> {
  const st = await fs.stat(path).catch(() => null)
  return st?.isFile() ? `${st.size}:${st.mtimeMs}` : null
}

export class LocalEdits {
  private readonly edits = new Map<string, Edit>()

  constructor(private readonly deps: Deps) {}

  async open(connId: string, remote: string): Promise<Result> {
    try {
      const command = await this.deps.editor()
      const key = `${connId}\0${remote}`
      let edit = this.edits.get(key)
      if (!edit) {
        edit = await this.create(connId, remote)
        this.edits.set(key, edit)
      } else if (!edit.failed && !edit.uploading && (await localState(edit.local)) === edit.saved) {
        // Nothing unsaved here: show the current content of the server
        await this.download(edit)
      }
      await (this.deps.launch ?? launchEditor)(command, edit.local)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  has(connId: string): boolean {
    return [...this.edits.values()].some((e) => e.connId === connId)
  }

  /** Connected again: uploads what could not be uploaded before */
  retry(connId: string): void {
    for (const edit of this.edits.values()) if (edit.connId === connId && edit.failed) void this.upload(edit)
  }

  /** Ends the edits of a connection. A copy with changes that are not on the server is kept. */
  async close(connId?: string): Promise<void> {
    await Promise.all(
      [...this.edits].map(async ([key, edit]) => {
        if (connId !== undefined && edit.connId !== connId) return
        this.edits.delete(key)
        if (edit.timer) {
          clearTimeout(edit.timer)
          void this.upload(edit)
        }
        await edit.uploading
        edit.watcher.close()
        const state = await localState(edit.local)
        if (!edit.failed && (state === null || state === edit.saved)) await fs.rm(edit.dir, { recursive: true, force: true }).catch(() => undefined)
      })
    )
  }

  private async create(connId: string, remote: string): Promise<Edit> {
    // mkdtemp creates the folder for this user only
    const dir = await fs.mkdtemp(join(tmpdir(), 'linterm-edit-'))
    try {
      const local = localChild(dir, posix.basename(remote))
      const edit: Edit = { connId, remote, dir, local, watcher: null!, timer: null, saved: '', remoteState: null, uploading: null, failed: false }
      await this.download(edit)
      // The folder is watched, because many programs save by replacing the file
      edit.watcher = watch(dir, () => {
        if (edit.timer) clearTimeout(edit.timer)
        edit.timer = setTimeout(() => void this.upload(edit), SAVE_DELAY_MS)
      })
      // E.g. the folder was removed: nothing left to watch
      edit.watcher.on('error', () => undefined)
      return edit
    } catch (err) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
      throw err
    }
  }

  private async download(edit: Edit): Promise<void> {
    edit.remoteState = await this.deps.state(edit.connId, edit.remote)
    await this.deps.fetch(edit.connId, edit.remote, edit.local)
    edit.saved = (await localState(edit.local)) ?? ''
  }

  private upload(edit: Edit): Promise<void> {
    edit.timer = null
    // Saved again during the upload: once more afterwards
    edit.uploading = (edit.uploading ?? Promise.resolve()).then(() => this.uploadNow(edit))
    const current = edit.uploading
    void current.then(() => {
      if (edit.uploading === current) edit.uploading = null
    })
    return current
  }

  private async uploadNow(edit: Edit): Promise<void> {
    const state = await localState(edit.local)
    if (state === null || (state === edit.saved && !edit.failed)) return
    const { connId, remote: path } = edit
    try {
      if (!sameState(await this.deps.state(connId, path), edit.remoteState) && !(await this.deps.confirmOverwrite(posix.basename(path)))) {
        throw new Error(t('The file was changed on the server in the meantime.'))
      }
      await this.deps.store(connId, edit.local, path)
      edit.saved = state
      edit.failed = false
      edit.remoteState = await this.deps.state(connId, path)
      this.deps.onEvent({ connId, path, state: 'uploaded' })
    } catch (err) {
      edit.failed = true
      this.deps.onEvent({
        connId,
        path,
        state: 'error',
        message: t('{msg} The changed file is kept in “{path}”.', { msg: err instanceof Error ? err.message : String(err), path: edit.local })
      })
    }
  }
}

/* ------------------------------------------------------------------ */
/* Selecting and starting the editor                                   */
/* ------------------------------------------------------------------ */

const LINUX_EDITORS = ['gnome-text-editor', 'gedit', 'kate', 'kwrite', 'xed', 'mousepad', 'pluma', 'featherpad', 'code']

async function inPath(name: string): Promise<string | null> {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    const path = join(dir, name)
    if (
      await fs.access(path, fs.constants.X_OK).then(
        () => true,
        () => false
      )
    )
      return path
  }
  return null
}

function output(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.on('error', () => resolve(''))
    child.on('close', () => resolve(out.trim()))
  })
}

/** The selected program, or the default text editor of the system */
export async function editorCommand(selected: string, platform: NodeJS.Platform = process.platform): Promise<EditorCommand> {
  if (selected) {
    if (platform === 'darwin' && extname(selected).toLowerCase() === '.app') return { file: '/usr/bin/open', args: ['-a', selected] }
    return { file: selected, args: [] }
  }
  if (platform === 'win32') return { file: join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'notepad.exe'), args: [] }
  if (platform === 'darwin') return { file: '/usr/bin/open', args: ['-t'] }
  const gtkLaunch = await inPath('gtk-launch')
  const xdgMime = gtkLaunch && (await inPath('xdg-mime'))
  if (gtkLaunch && xdgMime) {
    const id = await output(xdgMime, ['query', 'default', 'text/plain'])
    if (/^[\w.-]+\.desktop$/.test(id)) return { file: gtkLaunch, args: [id] }
  }
  for (const name of LINUX_EDITORS) {
    const path = await inPath(name)
    if (path) return { file: path, args: [] }
  }
  throw new Error(t('No text editor was found on this computer. Select a program in the settings under File browser.'))
}

export function launchEditor(command: EditorCommand, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = (): void => reject(new Error(t('“{program}” could not be started. Check the program in the settings under File browser.', { program: command.file })))
    try {
      const child = spawn(command.file, [...command.args, path], { detached: true, stdio: 'ignore', cwd: dirname(path) })
      child.once('error', fail)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    } catch {
      // E.g. a .cmd file, which Windows starts only through a shell
      fail()
    }
  })
}
