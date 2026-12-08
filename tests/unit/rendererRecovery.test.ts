import { describe, expect, it } from 'vitest'
import { RendererRecovery } from '@shared/rendererRecovery'

describe('RendererRecovery', () => {
  it('recreates the GPU renderer after a single context loss', () => {
    const r = new RendererRecovery()
    expect(r.lost(0)).toBe(true)
  })

  it('gives up after repeated losses within the window', () => {
    const r = new RendererRecovery(3, 60_000)
    expect(r.lost(0)).toBe(true)
    expect(r.lost(1_000)).toBe(true)
    expect(r.lost(2_000)).toBe(false)
  })

  it('forgets losses older than the window', () => {
    const r = new RendererRecovery(3, 60_000)
    expect(r.lost(0)).toBe(true)
    expect(r.lost(1_000)).toBe(true)
    expect(r.lost(120_000)).toBe(true)
    expect(r.lost(121_000)).toBe(true)
  })
})
