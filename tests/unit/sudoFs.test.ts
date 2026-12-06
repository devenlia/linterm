import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { ExecChannel } from '../../src/main/ssh/SshManager'
import { SudoError, SudoFs, sudoPath } from '../../src/main/sftp/SudoFs'

/** Records every command and answers with an empty, successful result. */
function recordingSudoFs(): { fs: SudoFs; commands: string[] } {
  const commands: string[] = []
  const fs = new SudoFs(async (_connId, command) => {
    commands.push(command)
    const ch = new PassThrough() as unknown as ExecChannel & PassThrough
    Object.assign(ch, { stderr: new PassThrough(), exitCode: 0 })
    ch.resume()
    setImmediate(() => {
      ch.push(null)
      ch.emit('close')
    })
    return ch
  })
  return { fs, commands }
}

describe('sudoPath', () => {
  it.each(['/', '/etc', '/var/www/-site', '~', '~/notes'])('accepts %s', (p) => {
    expect(() => sudoPath(p)).not.toThrow()
  })

  it.each(['-delete', '--help', 'etc', '', '.', '../etc', '~root/x'])('rejects %j', (p) => {
    expect(() => sudoPath(p)).toThrow(SudoError)
  })
})

describe('SudoFs with relative paths', () => {
  const bad = '-delete'

  it.each([
    ['list', (fs: SudoFs) => fs.list('c1', 'pw', bad)],
    ['stat', (fs: SudoFs) => fs.stat('c1', 'pw', bad)],
    ['mkdir', (fs: SudoFs) => fs.mkdir('c1', 'pw', bad)],
    ['rename (from)', (fs: SudoFs) => fs.rename('c1', 'pw', bad, '/tmp/x')],
    ['rename (to)', (fs: SudoFs) => fs.rename('c1', 'pw', '/tmp/x', bad)],
    ['remove', (fs: SudoFs) => fs.remove('c1', 'pw', ['/tmp/x', bad])],
    ['readStream', (fs: SudoFs) => fs.readStream('c1', 'pw', bad)],
    ['copyFrom', (fs: SudoFs) => fs.copyFrom('c1', 'pw', '/home/demo/.tmp', bad)]
  ])('%s runs no command', async (_name, op) => {
    const { fs, commands } = recordingSudoFs()
    await expect(op(fs)).rejects.toThrow(SudoError)
    expect(commands).toEqual([])
  })

  it('absolute paths still work', async () => {
    const { fs, commands } = recordingSudoFs()
    await fs.list('c1', 'pw', '/etc')
    await fs.remove('c1', 'pw', ['/tmp/a b', "/tmp/it's"])
    expect(commands).toEqual([
      expect.stringContaining("find '/etc' -mindepth 1"),
      expect.stringContaining(`rm -rf -- '/tmp/a b' '/tmp/it'\\''s'`)
    ])
  })
})
