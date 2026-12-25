import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { unexpectedEntries } = require('../../scripts/package-contents.cjs') as { unexpectedEntries(entries: string[]): string[] }

describe('contents of the packaged app', () => {
  it('accepts what the app needs', () => {
    expect(unexpectedEntries(['out', 'resources', 'node_modules', 'package.json'])).toEqual([])
  })

  it('names files of the project folder that must not be packaged', () => {
    expect(unexpectedEntries(['out', 'src', 'package.json', 'CLAUDE.md', 'docs'])).toEqual(['CLAUDE.md', 'docs', 'src'])
  })
})
