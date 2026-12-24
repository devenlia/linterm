/**
 * The packages offered for download, found by the end of their file name: the start contains the
 * product name and the version, which change between releases.
 */
const PACKAGES = [
  { system: 'Windows', label: 'Installer', suffix: '-windows-x64-setup.exe' },
  { system: 'Windows', label: 'ZIP', suffix: '-windows-x64.zip' },
  { system: 'Linux', label: '.deb', suffix: '_amd64.deb' },
  { system: 'Linux', label: 'AppImage', suffix: '-linux-x86_64.AppImage' },
  { system: 'macOS', label: 'Apple silicon', suffix: '-mac-arm64.dmg' },
  { system: 'macOS', label: 'Intel', suffix: '-mac-x64.dmg' }
]

const API = 'https://api.github.com/repos/devenlia/linterm/releases/latest'
const DOWNLOAD = 'https://github.com/devenlia/linterm/releases/download/'

/**
 * @param {{ tag_name: string, assets: { name: string, browser_download_url: string }[] }} release
 * @returns {{ version: string, systems: { name: string, files: { label: string, url: string }[] }[] }}
 */
export function toDownloads(release) {
  /** @type {Map<string, { label: string, url: string }[]>} */
  const systems = new Map()
  for (const { system, label, suffix } of PACKAGES) {
    const asset = release.assets.find((a) => a.name.endsWith(suffix))
    if (!asset) throw new Error(`Release ${release.tag_name} has no package that ends with ${suffix}`)
    if (!asset.browser_download_url.startsWith(DOWNLOAD)) throw new Error(`Unexpected download address ${asset.browser_download_url}`)
    systems.set(system, [...(systems.get(system) ?? []), { label, url: asset.browser_download_url }])
  }
  return { version: release.tag_name.replace(/^v/, ''), systems: [...systems].map(([name, files]) => ({ name, files })) }
}

/** Asks GitHub for the latest release while the website is built. Visitors never contact this API. */
export async function latestDownloads() {
  const token = process.env.GITHUB_TOKEN
  const response = await fetch(API, {
    headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to the request for the latest release`)
  return toDownloads(await response.json())
}
