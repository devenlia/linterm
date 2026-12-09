import { z } from 'zod'
import { t } from './i18n'

/**
 * Update check: asks GitHub for the latest published release and compares it with the running version.
 * Only runs when the user turned it on (setting `updateCheck`) or clicks "Check now".
 * Nothing is downloaded or installed; the user gets a link to the release page.
 */

export const RELEASES_API_URL = 'https://api.github.com/repos/devenlia/linterm/releases/latest'
export const RELEASE_PAGE_URL = 'https://github.com/devenlia/linterm/releases/tag/'
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 1024 * 1024

export interface UpdateInfo {
  current: string
  latest: string
  available: boolean
  /** Release page on GitHub (always built from the version, never taken from the response) */
  url: string
}

const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/
/** Running version with an optional pre-release suffix, e.g. the dev builds of dev-release.yml (1.2.1-dev.42.gabc1234) */
const CURRENT_VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,100}))?$/

/** "1.2.3" or "v1.2.3" → [1, 2, 3]; anything else (e.g. pre-releases) → null */
export function parseVersion(v: string): [number, number, number] | null {
  const m = VERSION.exec(v.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/**
 * Is `candidate` newer than `current`?
 * `candidate` must be a plain release (x.y.z): pre-releases and dev builds are never offered.
 * `current` may be a pre-release such as a dev build: as in semver, 1.2.0-dev.5 is older than 1.2.0,
 * so dev builds are told about stable releases that are newer than the version they are based on.
 */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate)
  const m = CURRENT_VERSION.exec(current.trim())
  if (!a || !m) return false
  const b = [Number(m[1]), Number(m[2]), Number(m[3])]
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!
  // Same x.y.z: the release is newer than a pre-release of it
  return m[4] !== undefined
}

const LatestReleaseSchema = z.object({ tag_name: z.string().max(100) })

/** Turns the GitHub API response into an UpdateInfo; throws on unexpected data. */
export function parseLatestRelease(json: unknown, current: string): UpdateInfo {
  const parsed = LatestReleaseSchema.safeParse(json)
  const version = parsed.success ? parseVersion(parsed.data.tag_name) : null
  if (!version) throw new Error(t('Unexpected response from the update server.'))
  const latest = version.join('.')
  return { current, latest, available: isNewer(latest, current), url: `${RELEASE_PAGE_URL}v${latest}` }
}

export type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>

/** Asks the update server for the latest release. `fetchFn` is Electron's `net.fetch` (uses the system proxy). */
export async function fetchLatestRelease(fetchFn: FetchFn, current: string, url = RELEASES_API_URL): Promise<UpdateInfo> {
  let res: Response
  try {
    res = await fetchFn(url, {
      // Generic client name – no data about the user, the system or the sessions
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LinTerm-update-check' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (err) {
    throw new Error(t('The update server could not be reached: {msg}', { msg: err instanceof Error ? err.message : String(err) }), { cause: err })
  }
  if (!res.ok) throw new Error(t('The update server returned an error (HTTP {status}).', { status: res.status }))
  const text = await res.text()
  if (text.length > MAX_RESPONSE_BYTES) throw new Error(t('Unexpected response from the update server.'))
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (err) {
    throw new Error(t('Unexpected response from the update server.'), { cause: err })
  }
  return parseLatestRelease(json, current)
}
