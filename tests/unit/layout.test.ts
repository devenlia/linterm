import { describe, expect, it } from 'vitest'
import { edgesOf, neighborPane, paneIds, removePane, splitPane, type PaneLayout } from '@shared/layout'

describe('layout', () => {
  const single: PaneLayout = { type: 'pane', id: 'p1' }

  it('teilt einen Bereich', () => {
    const l = splitPane(single, 'p1', 'p2', 'horizontal', 's1')
    expect(paneIds(l)).toEqual(['p1', 'p2'])
    expect(l.type).toBe('split')
  })

  it('teilt verschachtelt und entfernt wieder', () => {
    let l = splitPane(single, 'p1', 'p2', 'horizontal', 's1')
    l = splitPane(l, 'p2', 'p3', 'vertical', 's2')
    expect(paneIds(l)).toEqual(['p1', 'p2', 'p3'])
    const r = removePane(l, 'p2')!
    expect(paneIds(r)).toEqual(['p1', 'p3'])
    const r2 = removePane(r, 'p1')!
    expect(r2).toEqual({ type: 'pane', id: 'p3' })
    expect(removePane(r2, 'p3')).toBeNull()
  })

  it('lässt unbekannte IDs unverändert', () => {
    const l = splitPane(single, 'p1', 'p2', 'horizontal', 's1')
    expect(removePane(l, 'x')).toBe(l)
    expect(splitPane(l, 'x', 'y', 'vertical', 's')).toEqual(l)
  })

  it('findet Nachbarn', () => {
    let l = splitPane(single, 'p1', 'p2', 'horizontal', 's1')
    l = splitPane(l, 'p2', 'p3', 'vertical', 's2')
    expect(neighborPane(l, 'p1')).toBe('p2')
    expect(neighborPane(l, 'p3')).toBe('p2')
    expect(neighborPane(single, 'p1')).toBeNull()
  })

  it('fügt links bzw. oben ein', () => {
    const l = splitPane(single, 'p1', 'p0', 'horizontal', 's1', 'before')
    expect(paneIds(l)).toEqual(['p0', 'p1'])
  })

  it('erkennt Ränder', () => {
    // [p1 | (p2 / p3)]
    let l = splitPane(single, 'p1', 'p2', 'horizontal', 's1')
    l = splitPane(l, 'p2', 'p3', 'vertical', 's2')
    expect(edgesOf(l, 'p1')).toEqual({ top: true, left: true, right: false })
    expect(edgesOf(l, 'p2')).toEqual({ top: true, left: false, right: true })
    expect(edgesOf(l, 'p3')).toEqual({ top: false, left: false, right: true })
    expect(edgesOf(single, 'p1')).toEqual({ top: true, left: true, right: true })
  })
})
