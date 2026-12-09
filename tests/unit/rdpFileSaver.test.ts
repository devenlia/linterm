import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RdpFileSaver } from '../../src/main/rdp/RdpFileSaver'

let root: string
let base: string
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'linterm-rdpsave-'))
  root = join(base, 'target')
  mkdirSync(root)
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

async function save(saver: RdpFileSaver, id: string, parts: string[], content: string): Promise<void> {
  const fileId = await saver.create(id, parts, false)
  expect(fileId).not.toBeNull()
  await saver.write(fileId!, new TextEncoder().encode(content))
  await saver.close(fileId!, true)
}

describe('RdpFileSaver', () => {
  it('saves files and folders of a copied collection', async () => {
    const saver = new RdpFileSaver()
    const id = saver.begin(root)
    await save(saver, id, ['a.txt'], 'A')
    expect(await saver.create(id, ['docs'], true)).toBeNull()
    await save(saver, id, ['docs', 'sub', 'b.txt'], 'B')
    await saver.end(id)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('A')
    expect(readFileSync(join(root, 'docs', 'sub', 'b.txt'), 'utf8')).toBe('B')
  })

  it('never overwrites existing files or folders', async () => {
    writeFileSync(join(root, 'a.txt'), 'old')
    mkdirSync(join(root, 'docs'))
    const saver = new RdpFileSaver()
    const id = saver.begin(root)
    await save(saver, id, ['a.txt'], 'new')
    await saver.create(id, ['docs'], true)
    await save(saver, id, ['docs', 'b.txt'], 'B')
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('old')
    expect(readFileSync(join(root, 'a-2.txt'), 'utf8')).toBe('new')
    expect(readdirSync(join(root, 'docs'))).toEqual([])
    expect(readFileSync(join(root, 'docs-2', 'b.txt'), 'utf8')).toBe('B')
  })

  it('keeps names from the remote computer inside the target folder', async () => {
    const saver = new RdpFileSaver()
    const id = saver.begin(root)
    await save(saver, id, ['..', '..', 'evil.txt'], 'X')
    await save(saver, id, ['C:', 'x.txt'], 'Y')
    expect(readdirSync(base)).toEqual(['target'])
    expect(readFileSync(join(root, '_', '_', 'evil.txt'), 'utf8')).toBe('X')
    expect(existsSync(join(root, 'C_', 'x.txt'))).toBe(true)
  })

  it('removes incomplete files', async () => {
    const saver = new RdpFileSaver()
    const id = saver.begin(root)
    const failed = await saver.create(id, ['a.txt'], false)
    await saver.write(failed!, new Uint8Array([1, 2]))
    await saver.close(failed!, false)
    const open = await saver.create(id, ['b.txt'], false)
    await saver.write(open!, new Uint8Array([1]))
    await saver.end(id)
    expect(readdirSync(root)).toEqual([])
    await expect(saver.write(open!, new Uint8Array([1]))).rejects.toThrow()
  })

  it('rejects unknown saves and invalid paths', async () => {
    const saver = new RdpFileSaver()
    await expect(saver.create('nope', ['a'], false)).rejects.toThrow()
    const id = saver.begin(root)
    await expect(saver.create(id, [], false)).rejects.toThrow()
    await expect(saver.create(id, Array.from({ length: 40 }, () => 'd'), true)).rejects.toThrow()
  })
})
