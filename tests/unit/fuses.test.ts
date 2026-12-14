import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { fusesFor } = require('../../scripts/fuses.cjs') as { fusesFor(platform: string): Record<string, boolean> }

describe('Electron fuses of the packaged app', () => {
  it.each(['linux', 'win32', 'darwin'])('turns off NODE_OPTIONS and the inspector and loads only app.asar on %s', (platform) => {
    const fuses = fusesFor(platform)
    expect(fuses.enableNodeOptionsEnvironmentVariable).toBe(false)
    expect(fuses.enableNodeCliInspectArguments).toBe(false)
    expect(fuses.onlyLoadAppFromAsar).toBe(true)
  })

  it('turns off ELECTRON_RUN_AS_NODE except on Windows, where node-pty needs it', () => {
    expect(fusesFor('linux').runAsNode).toBe(false)
    expect(fusesFor('darwin').runAsNode).toBe(false)
    expect(fusesFor('win32').runAsNode).toBe(true)
  })

  it('checks the integrity of app.asar only on macOS, where electron-builder writes the hash', () => {
    expect(fusesFor('darwin').enableEmbeddedAsarIntegrityValidation).toBe(true)
    expect(fusesFor('linux').enableEmbeddedAsarIntegrityValidation).toBe(false)
    expect(fusesFor('win32').enableEmbeddedAsarIntegrityValidation).toBe(false)
  })

  it('uses only fuse names that electron-builder knows', () => {
    const known = ['runAsNode', 'enableCookieEncryption', 'enableNodeOptionsEnvironmentVariable', 'enableNodeCliInspectArguments', 'enableEmbeddedAsarIntegrityValidation', 'onlyLoadAppFromAsar', 'loadBrowserProcessSpecificV8Snapshot', 'grantFileProtocolExtraPrivileges']
    for (const name of Object.keys(fusesFor('linux'))) expect(known).toContain(name)
  })
})
