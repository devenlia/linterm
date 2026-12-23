import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LocalEditEvent } from '@shared/files'
import { editorCommand, LocalEdits } from '../../src/main/sftp/LocalEdits'
import { listLocal, makeLocalDir, renameLocal, trashLocal } from '../../src/main/sftp/LocalFiles'

let dir: string
beforeEach(async () => {
  dir = await fs.realpath(mkdtempSync(join(tmpdir(), 'linterm-local-')))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('Timed out')
}

describe('editing remote files in a local program', () => {
  let remote: { content: string; mtime: number }
  let opened: string[]
  let events: LocalEditEvent[]
  let overwrite: boolean
  let broken: boolean
  let edits: LocalEdits

  beforeEach(() => {
    remote = { content: 'old', mtime: 1 }
    opened = []
    events = []
    overwrite = false
    broken = false
    edits = new LocalEdits({
      fetch: async (_c, _r, local) => fs.writeFile(local, remote.content),
      store: async (_c, local) => {
        if (broken) throw new Error('Not connected.')
        remote = { content: await fs.readFile(local, 'utf8'), mtime: remote.mtime + 1 }
      },
      state: async () => ({ isDir: false, size: remote.content.length, mtime: remote.mtime }),
      confirmOverwrite: async () => overwrite,
      editor: async () => ({ file: 'editor', args: [] }),
      onEvent: (e) => events.push(e),
      launch: async (_cmd, path) => void opened.push(path)
    })
  })
  afterEach(async () => {
    await edits.close()
    for (const p of opened) await fs.rm(dirname(p), { recursive: true, force: true })
  })

  it('uploads every save, also when the program replaces the file', async () => {
    expect(await edits.open('c1', '/etc/app.conf')).toEqual({ ok: true, value: undefined })
    const path = opened[0]!
    expect(path.endsWith('app.conf')).toBe(true)
    await fs.writeFile(path, 'first')
    await until(() => events.length === 1)
    expect(remote.content).toBe('first')
    await fs.writeFile(`${path}~`, 'second')
    await fs.rename(`${path}~`, path)
    await until(() => events.length === 2)
    expect(remote.content).toBe('second')
    expect(events.map((e) => e.state)).toEqual(['uploaded', 'uploaded'])
    await edits.close('c1')
    await expect(fs.access(dirname(path))).rejects.toThrow()
  })

  it('does not overwrite changes of others without a confirmation', async () => {
    await edits.open('c1', '/f')
    remote = { content: 'theirs', mtime: 9 }
    await fs.writeFile(opened[0]!, 'mine')
    await until(() => events.length === 1)
    expect(events[0]).toMatchObject({ state: 'error', message: expect.stringContaining(opened[0]!) })
    expect(remote.content).toBe('theirs')
    overwrite = true
    await fs.writeFile(opened[0]!, 'mine again')
    await until(() => events.length === 2)
    expect(remote.content).toBe('mine again')
  })

  it('keeps a file that could not be uploaded, and uploads it after connecting again', async () => {
    await edits.open('c1', '/f')
    broken = true
    await fs.writeFile(opened[0]!, 'unsaved')
    await until(() => events.length === 1)
    broken = false
    edits.retry('c1')
    await until(() => events.length === 2)
    expect(remote.content).toBe('unsaved')

    broken = true
    await fs.writeFile(opened[0]!, 'lost?')
    await until(() => events.length === 3)
    await edits.close('c1')
    expect(await fs.readFile(opened[0]!, 'utf8')).toBe('lost?')
  })

  it('shows the current content when the file is opened again', async () => {
    await edits.open('c1', '/f')
    remote = { content: 'newer', mtime: 5 }
    await edits.open('c1', '/f')
    expect(opened[1]).toBe(opened[0])
    expect(await fs.readFile(opened[0]!, 'utf8')).toBe('newer')
    expect(events).toEqual([])
  })

  it('never starts the file itself', async () => {
    expect(await editorCommand('/opt/editor/bin/edit', 'linux')).toEqual({ file: '/opt/editor/bin/edit', args: [] })
    expect(await editorCommand('/Applications/Edit.app', 'darwin')).toEqual({ file: '/usr/bin/open', args: ['-a', '/Applications/Edit.app'] })
    expect(await editorCommand('', 'darwin')).toEqual({ file: '/usr/bin/open', args: ['-t'] })
    expect((await editorCommand('', 'win32')).file).toMatch(/notepad\.exe$/)
  })
})

describe('files of this computer', () => {
  it('lists a folder with its parents', async () => {
    await fs.mkdir(join(dir, 'sub'))
    await fs.writeFile(join(dir, 'f'), 'abc')
    const r = await listLocal(dir)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.path).toBe(dir)
    expect(r.value.parent).toBe(dirname(dir))
    expect(r.value.crumbs.at(-1)!.path).toBe(dir)
    expect(r.value.crumbs[0]!.path).toBe(r.value.crumbs[0]!.name)
    expect(r.value.entries.map((e) => [e.name, e.isDir]).sort()).toEqual([
      ['f', false],
      ['sub', true]
    ])
    expect(await listLocal(join(dir, 'missing'))).toEqual({ ok: false, error: 'The file or folder does not exist.' })
  })

  it('creates, renames and removes only inside the folder', async () => {
    expect((await makeLocalDir(dir, 'a')).ok).toBe(true)
    expect(await makeLocalDir(dir, 'a')).toEqual({ ok: false, error: '“a” already exists.' })
    expect((await makeLocalDir(dir, '../b')).ok).toBe(false)
    expect((await renameLocal(join(dir, 'a'), '../b')).ok).toBe(false)
    expect((await renameLocal(join(dir, 'a'), 'b')).ok).toBe(true)
    const trashed: string[] = []
    await trashLocal([join(dir, 'b')], async (p) => void trashed.push(p))
    expect(trashed).toEqual([join(dir, 'b')])
  })
})
