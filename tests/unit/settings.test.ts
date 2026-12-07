import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SettingsSchema } from '@shared/types'

describe('file browser position', () => {
  it('opens next to the terminal by default and for older settings files', () => {
    expect(DEFAULT_SETTINGS.sftpPosition).toBe('right')
    expect(SettingsSchema.parse({ theme: 'dark', sftpWidth: 400 }).sftpPosition).toBe('right')
  })

  it('keeps the sidebar position and ignores unknown values', () => {
    expect(SettingsSchema.parse({ sftpPosition: 'sidebar' }).sftpPosition).toBe('sidebar')
    expect(SettingsSchema.parse({ sftpPosition: 'left' }).sftpPosition).toBe('right')
  })
})
