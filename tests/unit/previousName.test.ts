import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { copyPreviousData } from '../../src/main/previousName'

let from: string
let to: string
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'linterm-name-'))
  from = join(dir, 'LinTerm')
  to = join(dir, 'LinTerm Community Edition')
  mkdirSync(from)
})
const write = (dir: string, name: string, text: string): void => writeFileSync(join(dir, name), text)
const read = (dir: string, name: string): string => readFileSync(join(dir, name), 'utf8')

describe('data of the previous name', () => {
  it('is copied at the first start and stays in the previous folder; saved passwords are not copied', () => {
    for (const name of ['sessions.json', 'settings.json', 'known_hosts.json', 'secrets.json']) write(from, name, `old ${name}`)
    mkdirSync(join(from, 'Cache'))
    copyPreviousData(from, to)
    expect(readdirSync(to).sort()).toEqual(['known_hosts.json', 'sessions.json', 'settings.json'])
    expect(read(to, 'sessions.json')).toBe('old sessions.json')
    expect(readdirSync(from)).toHaveLength(5)
  })

  it('never replaces files of the new name', () => {
    write(from, 'sessions.json', 'old')
    write(from, 'settings.json', 'old')
    mkdirSync(to)
    write(to, 'settings.json', 'new')
    copyPreviousData(from, to)
    expect([read(to, 'sessions.json'), read(to, 'settings.json')]).toEqual(['old', 'new'])
    write(from, 'sessions.json', 'changed later')
    copyPreviousData(from, to)
    expect(read(to, 'sessions.json')).toBe('old')
  })

  it('is not needed for a new installation', () => {
    copyPreviousData(from, to)
    copyPreviousData(join(from, 'missing'), to)
    expect(() => readdirSync(to)).toThrow('ENOENT')
  })
})
