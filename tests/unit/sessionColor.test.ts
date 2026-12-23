import { describe, expect, it } from 'vitest'
import { SESSION_COLORS, SessionConfigSchema } from '@shared/types'

const config = { protocol: 'ssh', host: 'example.com', port: 22, username: 'alice', auth: 'password' }

describe('session color', () => {
  it('is gray by default', () => {
    expect(SESSION_COLORS[0]).toBe('gray')
    expect(SessionConfigSchema.parse(config).color).toBe('gray')
  })

  it('is gray for sessions of earlier versions that had no color, and keeps the others', () => {
    expect(SessionConfigSchema.parse({ ...config, color: 'none' }).color).toBe('gray')
    expect(SessionConfigSchema.parse({ ...config, color: 'red' }).color).toBe('red')
  })
})
