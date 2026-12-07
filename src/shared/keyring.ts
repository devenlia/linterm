/**
 * Readable name of the keyring of the operating system that Electron's safeStorage uses.
 * `linuxBackend` is the value of `safeStorage.getSelectedStorageBackend()` (Linux only).
 */
export function keyringName(platform: string, linuxBackend = ''): string {
  if (platform === 'win32') return 'Windows DPAPI'
  if (platform === 'darwin') return 'macOS Keychain'
  if (linuxBackend === 'gnome_libsecret') return 'Secret Service (libsecret)'
  if (/^kwallet\d*$/.test(linuxBackend)) return 'KWallet'
  return linuxBackend || 'unknown'
}
