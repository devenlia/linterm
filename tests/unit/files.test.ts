import { describe, expect, it } from 'vitest'
import { addSample, compareFiles, folderMode, modeString, numberedName, parseMode, replacesNewer, sortFiles, speedOf, syncAction, type FileDiff } from '@shared/files'
import type { RemoteEntry } from '@shared/types'

const entry = (name: string, e: Partial<RemoteEntry> = {}): RemoteEntry => ({ name, path: `/${name}`, isDir: false, isLink: false, size: 0, mtime: 0, mode: 0o100644, ...e })

describe('names and permissions', () => {
  it('numbers names before the extension', () => {
    expect(numberedName('report.txt', 2)).toBe('report (2).txt')
    expect(numberedName('.bashrc', 2)).toBe('.bashrc (2)')
    expect(numberedName('conf.d', 3, true)).toBe('conf.d (3)')
  })

  it('shows permissions like ls', () => {
    expect(modeString(0o100755)).toBe('rwxr-xr-x')
    expect(modeString(0o104755)).toBe('rwsr-xr-x')
    expect(modeString(0o102644)).toBe('rw-r-Sr--')
    expect(modeString(0o041777)).toBe('rwxrwxrwt')
  })

  it('reads octal permissions', () => {
    expect(parseMode('644')).toBe(0o644)
    expect(parseMode(' 2755 ')).toBe(0o2755)
    for (const bad of ['', '64', '888', '75555', 'rwx']) expect(parseMode(bad)).toBeNull()
  })

  it('lets everyone who may read a folder open it', () => {
    expect(folderMode(0o640)).toBe(0o750)
    expect(folderMode(0o644)).toBe(0o755)
    expect(folderMode(0o600)).toBe(0o700)
  })
})

describe('sorting', () => {
  const list = [entry('b10', { size: 1, mtime: 3 }), entry('b9', { size: 5, mtime: 1 }), entry('z', { isDir: true }), entry('a', { isDir: true })]
  const names = (key: 'name' | 'size' | 'mtime', desc: boolean): string[] => sortFiles(list, { key, desc }).map((e) => e.name)

  it('keeps folders first in both directions', () => {
    expect(names('name', false)).toEqual(['a', 'z', 'b9', 'b10'])
    expect(names('name', true)).toEqual(['z', 'a', 'b10', 'b9'])
    expect(names('size', true)).toEqual(['a', 'z', 'b9', 'b10'])
    expect(names('mtime', true)).toEqual(['a', 'z', 'b10', 'b9'])
  })
})

describe('comparing folders', () => {
  const f = (size: number, mtime: number): { size: number; mtime: number } => ({ size, mtime })

  it('finds new and changed files and tolerates rounded times', () => {
    const r = compareFiles(
      new Map([
        ['same', f(1, 10_900)],
        ['changed', f(1, 50_000)],
        ['only/local', f(1, 0)]
      ]),
      new Map([
        ['same', f(1, 10_000)],
        ['changed', f(2, 10_000)],
        ['remote', f(1, 0)]
      ])
    )
    expect(r.equal).toBe(1)
    expect(r.diffs.map((d) => d.path)).toEqual(['changed', 'only/local', 'remote'])
  })

  const local: FileDiff = { path: 'l', local: f(1, 0), remote: null }
  const remote: FileDiff = { path: 'r', local: null, remote: f(1, 0) }
  const newerLocal: FileDiff = { path: 'n', local: f(1, 90_000), remote: f(1, 0) }
  const unclear: FileDiff = { path: 'u', local: f(1, 0), remote: f(2, 0) }

  it('deletes only when asked to', () => {
    expect(syncAction(remote, 'upload', false)).toBeNull()
    expect(syncAction(remote, 'upload', true)).toBe('deleteRemote')
    expect(syncAction(local, 'download', false)).toBeNull()
    expect(syncAction(local, 'download', true)).toBe('deleteLocal')
  })

  it('copies the newer file in both directions and never deletes', () => {
    expect([local, remote, newerLocal, unclear].map((d) => syncAction(d, 'both', true))).toEqual(['upload', 'download', 'upload', null])
  })

  it('reports when a newer file is replaced', () => {
    expect(replacesNewer(newerLocal, 'download')).toBe(true)
    expect(replacesNewer(newerLocal, 'upload')).toBe(false)
    expect(replacesNewer(local, 'upload')).toBe(false)
  })
})

describe('speed', () => {
  it('uses the last seconds and starts again after a restart', () => {
    let s = addSample([], { at: 0, bytes: 0 })
    expect(speedOf(s)).toBeNull()
    s = addSample(s, { at: 1000, bytes: 1000 })
    expect(speedOf(s)).toBe(1000)
    s = addSample(s, { at: 6000, bytes: 11_000 })
    s = addSample(s, { at: 7000, bytes: 31_000 })
    expect(speedOf(s)).toBe(20_000)
    expect(speedOf(addSample(s, { at: 7100, bytes: 0 }))).toBeNull()
  })
})
