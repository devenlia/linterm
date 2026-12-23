import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, colorTarget, resolveColor, SessionConfigSchema, SettingsSchema } from '@shared/types'

const config = { protocol: 'ssh', host: 'example.com', port: 22, username: 'alice', auth: 'password' }

describe('session color', () => {
  it('is only set when a color was selected; "none" of earlier versions means the default', () => {
    expect(SessionConfigSchema.parse(config).color).toBeUndefined()
    expect(SessionConfigSchema.parse({ ...config, color: 'none' }).color).toBeUndefined()
    expect(SessionConfigSchema.parse({ ...config, color: 'red' }).color).toBe('red')
  })

  it('falls back to the default color of the type from the settings', () => {
    expect(resolveColor(DEFAULT_SETTINGS, 'ssh')).toBe('gray')
    expect(resolveColor(DEFAULT_SETTINGS, 'rdp')).toBe('blue')
    expect(resolveColor(DEFAULT_SETTINGS, 'local')).toBe('teal')
    expect(resolveColor({ ...DEFAULT_SETTINGS, sshColor: 'pink' }, 'ssh')).toBe('pink')
    expect(resolveColor(DEFAULT_SETTINGS, 'rdp', 'red')).toBe('red')
  })

  it('uses the color of the most similar type for types without a setting', () => {
    expect((['sftp', 'telnet', 'serial', 'vnc', 'command'] as const).map(colorTarget)).toEqual(['sftp', 'ssh', 'ssh', 'rdp', 'local'])
  })

  it('replaces unknown default colors in the settings file', () => {
    const settings = SettingsSchema.parse({ sshColor: 'none', rdpColor: 'green' })
    expect([settings.sshColor, settings.rdpColor, settings.localColor]).toEqual(['gray', 'green', 'teal'])
  })
})
