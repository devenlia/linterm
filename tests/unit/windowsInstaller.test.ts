import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const read = (file: string): string => readFileSync(join(root, file), 'utf8')

describe('Windows installer', () => {
  const builderConfig = read('electron-builder.yml')
  const nsisSection = /^nsis:\n((?: {2}.*\n|\s*\n)*)/m.exec(builderConfig)?.[1] ?? ''

  it('keeps shortcuts and taskbar pins when a new version is installed over an old one', () => {
    // electron-builder recreates the shortcuts on every manual update when this option is on,
    // which removes the user's taskbar pin (see build/installer.nsh).
    expect(nsisSection).toMatch(/^ {2}allowToChangeInstallationDirectory: false$/m)
  })

  it('still lets the user select the installation directory', () => {
    const script = read('build/installer.nsh')
    const page = /!macro customPageAfterChangeDir\n([\s\S]*?)!macroend/.exec(script)?.[1] ?? ''
    expect(page).toContain('!insertmacro skipPageIfUpdated')
    expect(page).toContain('!insertmacro MUI_PAGE_DIRECTORY')
    expect(page).toContain('!define MUI_PAGE_CUSTOMFUNCTION_PRE instFilesPre')
  })

  it('gives the app window the same AppUserModelID as the installed shortcuts', () => {
    const appId = /^appId: (\S+)$/m.exec(builderConfig)?.[1]
    expect(appId).toBe('com.devenlia.linterm.community')
    expect(read('src/main/index.ts')).toContain(`app.setAppUserModelId('${appId}')`)
  })
})
