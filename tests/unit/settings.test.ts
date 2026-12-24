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

describe('session list order', () => {
  it('sorts by name with sessions first by default and for older settings files', () => {
    expect(DEFAULT_SETTINGS.sessionTreeSort).toBe('name-sessions-first')
    expect(SettingsSchema.parse({ theme: 'dark' }).sessionTreeSort).toBe('name-sessions-first')
  })

  it('keeps the chosen order and ignores unknown values', () => {
    expect(SettingsSchema.parse({ sessionTreeSort: 'manual' }).sessionTreeSort).toBe('manual')
    expect(SettingsSchema.parse({ sessionTreeSort: 'name-folders-first' }).sessionTreeSort).toBe('name-folders-first')
    expect(SettingsSchema.parse({ sessionTreeSort: 'random' }).sessionTreeSort).toBe('name-sessions-first')
  })
})

describe('tabs opened at startup', () => {
  it('opens pinned tabs again by default and for older settings files', () => {
    expect(DEFAULT_SETTINGS.restoreTabs).toBe('pinned')
    expect(SettingsSchema.parse({ theme: 'dark' }).restoreTabs).toBe('pinned')
  })

  it('keeps the selected value', () => {
    expect(SettingsSchema.parse({ restoreTabs: 'off' }).restoreTabs).toBe('off')
    expect(SettingsSchema.parse({ restoreTabs: 'all' }).restoreTabs).toBe('all')
  })
})
