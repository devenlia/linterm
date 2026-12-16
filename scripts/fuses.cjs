// Electron fuses of the packaged app: switches compiled into the Electron binary that turn off ways to run
// other code with the identity of LinTerm (for example its macOS keychain entry or a Windows publisher rule).
// Applied in after-pack.cjs, before the app is signed. See https://www.electronjs.org/docs/latest/tutorial/fuses

/**
 * Fuses for one platform (electron-builder names, see FuseOptionsV1 in app-builder-lib).
 * @param {string} platform electronPlatformName: 'linux', 'win32' or 'darwin'
 */
function fusesFor(platform) {
  return {
    // ELECTRON_RUN_AS_NODE: stays on for Windows only, because node-pty forks a Node helper there to end the
    // processes of a closed local terminal (conpty_console_list_agent)
    runAsNode: platform === 'win32',
    // NODE_OPTIONS and NODE_EXTRA_CA_CERTS
    enableNodeOptionsEnvironmentVariable: false,
    // --inspect and SIGUSR1; Playwright needs it, see LINTERM_NO_FUSES in after-pack.cjs
    enableNodeCliInspectArguments: false,
    // Load the app only from app.asar, never from a folder "app" next to it
    onlyLoadAppFromAsar: true,
    // Check app.asar against the hash in Info.plist; electron-builder writes that hash only for macOS
    enableEmbeddedAsarIntegrityValidation: platform === 'darwin'
  }
}

module.exports = { fusesFor }
