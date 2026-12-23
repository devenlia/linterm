import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { splitCommand } from '@shared/commandLine'
import { expandHome, findProgram } from '../../src/main/local/findProgram'
import { LocalTerminals } from '../../src/main/local/LocalTerminals'

const argv = (line: string): string[] | string => {
  const r = splitCommand(line)
  return r.ok ? r.argv : r.error
}

describe('splitCommand', () => {
  it('splits at spaces and keeps quoted text together', () => {
    expect(argv('docker exec -it web sh')).toEqual(['docker', 'exec', '-it', 'web', 'sh'])
    expect(argv(`bash -c "echo 'a b' | wc -c"`)).toEqual(['bash', '-c', "echo 'a b' | wc -c"])
    expect(argv(`a '' "b\\"c" d\\ e`)).toEqual(['a', '', 'b"c', 'd e'])
    expect(argv('"C:\\Program Files\\x\\x.exe" C:\\temp\\y')).toEqual(['C:\\Program Files\\x\\x.exe', 'C:\\temp\\y'])
  })

  it('expands nothing', () => {
    expect(argv('echo $HOME; rm *')).toEqual(['echo', '$HOME;', 'rm', '*'])
  })

  it('reports empty commands and open quotes', () => {
    expect(argv('  ')).toBe('empty')
    expect(argv('""')).toBe('empty')
    expect(argv('echo "a')).toBe('quote')
  })
})

describe('findProgram', () => {
  it('finds programs by name in PATH and by path, never in the current folder', async () => {
    expect(await findProgram(process.execPath)).toBe(process.execPath)
    expect(await findProgram('no-such-program-lt')).toBeNull()
    expect(await findProgram('./package.json')).toBeNull()
    expect(await findProgram('package.json', { PATH: '.' })).toBeNull()
    expect(expandHome('~')).toBe(homedir())
    expect(expandHome('~/x')).toBe(join(homedir(), 'x'))
  })

  it.runIf(process.platform !== 'win32')('needs an executable file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'linterm-bin-'))
    writeFileSync(join(dir, 'tool'), '')
    expect(await findProgram('tool', { PATH: dir })).toBeNull()
    chmodSync(join(dir, 'tool'), 0o755)
    expect(await findProgram('tool', { PATH: dir })).toBe(join(dir, 'tool'))
  })
})

describe('command in a terminal', () => {
  let out = ''
  const ended: string[] = []
  const local = new LocalTerminals({ data: (_id, d) => (out += d), exit: (id) => ended.push(id) })
  afterEach(() => {
    local.closeAll()
    out = ''
    ended.length = 0
  })
  const node = `"${process.execPath}"`

  it('starts the program with its arguments in the start directory and reports the end', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'linterm-cwd-')))
    const r = await local.spawnCommand('p', 200, 24, `${node} -e "console.log(process.cwd(), process.argv[1])" "$HOME;x"`, dir)
    expect(r).toEqual({ ok: true, value: undefined })
    await expect.poll(() => ended, { timeout: 10_000 }).toEqual(['p'])
    expect(out).toContain('$HOME;x')
    expect(out.toLowerCase()).toContain(dir.toLowerCase())
  })

  it('explains what is wrong', async () => {
    const error = async (command: string, dir = ''): Promise<string> => {
      const r = await local.spawnCommand('p', 80, 24, command, dir)
      return r.ok ? '' : r.error
    }
    expect(await error('no-such-program-lt x')).toBe('The program “no-such-program-lt” was not found on this computer.')
    expect(await error(node, join(tmpdir(), 'no-such-folder-lt'))).toContain('does not exist')
    expect(await error(node, 'relative')).toContain('does not exist')
    expect(await error('a "b')).toContain('not closed')
  })
})
