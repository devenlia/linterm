import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

/** Replaces "~" at the start of a path with the home folder */
export function expandHome(path: string): string {
  if (path === '~') return homedir()
  return path.startsWith('~/') || path.startsWith('~\\') ? join(homedir(), path.slice(2)) : path
}

/**
 * Full path of a program: a path as entered, or a name that is looked up in PATH. Windows adds the extension
 * (docker → docker.exe). Never searches the current folder. Returns null if there is no such program.
 */
export async function findProgram(name: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const win = process.platform === 'win32'
  const extensions = win ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : ['']
  const program = expandHome(name)
  const hasFolder = /[/\\]/.test(program)
  if (hasFolder && !isAbsolute(program)) return null
  const folders = hasFolder ? [''] : (env.PATH ?? env.Path ?? '').split(delimiter).filter((dir) => isAbsolute(dir))
  for (const folder of folders) {
    for (const ext of extensions) {
      const file = folder ? join(folder, program + ext) : program + ext
      if (await isProgram(file, win)) return file
    }
  }
  return null
}

async function isProgram(file: string, win: boolean): Promise<boolean> {
  // A name without extension is no program on Windows (e.g. shell scripts next to docker.exe)
  if (win && !/\.[^.\\/]+$/.test(file)) return false
  try {
    await access(file, win ? constants.F_OK : constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}
