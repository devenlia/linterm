import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setLocale, t } from '@shared/i18n'
import { availableSettings, itemPage, searchSettings, SETTINGS_GROUPS, SETTINGS_ITEMS, SETTINGS_PAGES, SETTINGS_SECTIONS, type SettingsItemId } from '@shared/settingsIndex'

const ids = Object.keys(SETTINGS_ITEMS) as SettingsItemId[]
const search = (q: string): SettingsItemId[] => [...(searchSettings(q, t) ?? [])]

describe('Settings index', () => {
  it('assigns every section to a page and every page to a group, and leaves no page empty', () => {
    const pages = new Set<string>(SETTINGS_PAGES.map((p) => p.id))
    const groups = new Set<string>(SETTINGS_GROUPS.map((g) => g.id))
    for (const p of SETTINGS_PAGES) expect(groups.has(p.group)).toBe(true)
    for (const s of Object.values(SETTINGS_SECTIONS)) expect(pages.has(s.page)).toBe(true)
    for (const p of SETTINGS_PAGES) expect(ids.some((id) => itemPage(id) === p.id)).toBe(true)
  })

  it('has every setting and section in the settings dialog', () => {
    const src = readFileSync(join(__dirname, '../../src/renderer/src/components/dialogs/SettingsDialog.tsx'), 'utf8')
    const missingItems = ids.filter((id) => !src.includes(`id="${id}"`) && !src.includes(`'${id}'`))
    const missingSections = Object.keys(SETTINGS_SECTIONS).filter((id) => !src.includes(`id="${id}"`) && !src.includes(`section="${id}"`))
    expect(missingItems).toEqual([])
    expect(missingSections).toEqual([])
  })
})

describe('availableSettings()', () => {
  it('has every setting in the desktop app', () => {
    expect([...availableSettings([])]).toEqual(ids)
  })

  it('leaves out the settings of functions that do not exist', () => {
    const without = availableSettings(['localTerminal', 'logs', 'ownWindow'])
    expect(ids.filter((id) => !without.has(id))).toEqual([
      'confirmQuit',
      'localColor',
      'localShell',
      'rdpCaptureSystemKeys',
      'sessionLog',
      'sessionLogLocal',
      'sessionLogDir',
      'sessionLogFormat',
      'sessionLogTimestamps',
      'sessionLogFileName',
      'sessionLogMaxSizeMb',
      'appLogLevel',
      'appLogDir',
      'appLogExport'
    ])
  })
})

describe('searchSettings()', () => {
  afterEach(() => setLocale('en'))

  it('filters nothing for an empty query', () => {
    expect(searchSettings('', t)).toBeNull()
    expect(searchSettings('   ', t)).toBeNull()
  })

  it('finds settings by label, hint and keywords, ignoring case', () => {
    expect(search('LINE HEIGHT')).toEqual(['lineHeight'])
    expect(search('administrator')).toContain('sudoWarning')
    expect(search('2fa')).toEqual(['rdpToken'])
  })

  it('requires every word of the query', () => {
    expect(search('socket ssh')).toEqual(['agentSocket'])
    expect(search('socket rdp')).toEqual([])
  })

  it('finds the actions page by its topic and by how actions are run', () => {
    expect(search('actions')).toEqual(expect.arrayContaining(['actions', 'actionsRun']))
    expect(search('script')).toContain('actions')
    expect(search('right-click')).toContain('actionsRun')
    setLocale('de')
    expect(search('aktionen')).toEqual(expect.arrayContaining(['actions', 'actionsRun']))
  })

  it('matches section and page names', () => {
    expect(search('mouse')).toEqual(expect.arrayContaining(['rightClickAction', 'copyOnSelect', 'middleClickPaste']))
    const rdp = search('rdp')
    expect(rdp).toEqual(expect.arrayContaining(['rdpCredential', 'rdpToken']))
    expect(rdp).not.toContain('sshCredential')
  })

  it('finds the credentials by username, password and domain', () => {
    expect(search('domain')).toEqual(expect.arrayContaining(['credentials', 'rdpCredential']))
    expect(search('domain')).not.toContain('sshCredential')
    expect(search('password ssh')).toContain('sshCredential')
  })

  it('searches the displayed language and English, without accents', () => {
    setLocale('de')
    expect(search('zeilenhöhe')).toEqual(['lineHeight'])
    expect(search('line height')).toEqual(['lineHeight'])
    expect(search('schlussel')).toEqual(expect.arrayContaining(['agentKeys']))
  })

  it('returns an empty result when nothing matches', () => {
    expect(search('no such setting')).toEqual([])
  })
})
