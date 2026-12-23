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
    ['chmod', (fs: SudoFs) => fs.chmod('c1', 'pw', bad, 0o644)],
    ['chmodRecursive', (fs: SudoFs) => fs.chmodRecursive('c1', 'pw', bad, 0o644, 0o755)],
    ['setTime', (fs: SudoFs) => fs.setTime('c1', 'pw', bad, 0)],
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

/** SudoFs whose single command fails with the given stderr output and exit code. */
function failingSudoFs(stderr: string, exitCode: number): SudoFs {
  return new SudoFs(async () => {
    const ch = new PassThrough() as unknown as ExecChannel & PassThrough
    const err = new PassThrough()
    Object.assign(ch, { stderr: err, exitCode })
    ch.resume()
    // stderr first: the channel closes once its output has ended
    err.end(stderr, () => ch.push(null))
    return ch
  })
}

describe('SudoFs errors', () => {
  it('marks a rejected password', async () => {
    const err = await failingSudoFs('Sorry, try again.\nsudo: 1 incorrect password attempt\n', 1).validate('c1', 'pw').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SudoError)
    expect((err as SudoError).message).toBe('Incorrect sudo password.')
    expect((err as SudoError).passwordRejected).toBe(true)
  })

  it.each([
    ['not permitted', 'demo is not in the sudoers file.\n', 1],
    ['other failure', '', 127]
  ])('does not mark %s as a rejected password', async (_name, stderr, code) => {
    const err = await failingSudoFs(stderr, code).validate('c1', 'pw').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SudoError)
    expect((err as SudoError).passwordRejected).toBe(false)
  })

  it('describes a failure without output in English', async () => {
    const err = await failingSudoFs('', 127).validate('c1', 'pw').catch((e: unknown) => e)
    expect((err as Error).message).toBe('The command failed with exit code 127.')
  })
})
