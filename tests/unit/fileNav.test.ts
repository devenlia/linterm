import { describe, expect, it } from 'vitest'
import { stepIndex, typeAheadIndex } from '../../src/shared/fileNav'

describe('stepIndex', () => {
  it('starts at the first or last row', () => {
    expect(stepIndex(-1, 1, 5)).toBe(0)
    expect(stepIndex(-1, -1, 5)).toBe(4)
  })
  it('moves and stops at the ends', () => {
    expect(stepIndex(2, 1, 5)).toBe(3)
    expect(stepIndex(4, 1, 5)).toBe(4)
    expect(stepIndex(0, -1, 5)).toBe(0)
    expect(stepIndex(1, -Infinity, 5)).toBe(0)
    expect(stepIndex(1, Infinity, 5)).toBe(4)
  })
  it('handles empty lists', () => {
    expect(stepIndex(-1, 1, 0)).toBe(-1)
  })
})

describe('typeAheadIndex', () => {
  const names = ['backups', 'config', 'Containers', 'docs', 'notes.txt']

  it('jumps to the first entry with the typed prefix, case-insensitive', () => {
    expect(typeAheadIndex(names, 'd', -1)).toBe(3)
    expect(typeAheadIndex(names, 'con', -1)).toBe(1)
    expect(typeAheadIndex(names, 'cont', 1)).toBe(2)
    expect(typeAheadIndex(names, 'N', -1)).toBe(4)
  })

  it('keeps the current entry while it still matches a longer prefix', () => {
    expect(typeAheadIndex(names, 'co', 1)).toBe(1)
  })

  it('moves on to the next entry when the same letter is typed again', () => {
    expect(typeAheadIndex(names, 'c', 1)).toBe(2)
    expect(typeAheadIndex(names, 'cc', 1)).toBe(2)
    // wraps around
    expect(typeAheadIndex(names, 'c', 2)).toBe(1)
  })

  it('returns -1 when nothing matches', () => {
    expect(typeAheadIndex(names, 'x', 0)).toBe(-1)
    expect(typeAheadIndex([], 'a', -1)).toBe(-1)
    expect(typeAheadIndex(names, '', 0)).toBe(-1)
  })
})
