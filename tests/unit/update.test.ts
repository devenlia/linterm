import { describe, expect, it } from 'vitest'
import { SettingsSchema } from '@shared/types'
import { fetchLatestRelease, isNewer, parseLatestRelease, parseVersion, RELEASES_API_URL, type FetchFn } from '@shared/update'

describe('parseVersion / isNewer', () => {
  it('reads plain versions and tags', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('v10.0.12')).toEqual([10, 0, 12])
    expect(parseVersion('1.2')).toBeNull()
    expect(parseVersion('1.2.3-beta.1')).toBeNull()
    expect(parseVersion('latest')).toBeNull()
  })

  it('never treats a rolling dev build as an update, in either direction', () => {
    // Version format of dev-release.yml: next patch + "-dev.<run>.g<sha>"
    expect(parseVersion('1.1.3-dev.42.gabc1234')).toBeNull()
    expect(isNewer('1.1.3-dev.42.gabc1234', '1.1.2')).toBe(false)
    expect(isNewer('1.1.3-dev.43.gdef5678', '1.1.3-dev.42.gabc1234')).toBe(false)
  })

  it('offers a newer stable release to a dev build', () => {
    // Dev build made before the 1.2.0 release commit
    expect(isNewer('1.2.0', '1.1.3-dev.15.ga5ba713')).toBe(true)
    expect(isNewer('v1.2.0', '1.1.3-dev.15.ga5ba713')).toBe(true)
    // A pre-release of a version is older than the release itself (semver)
    expect(isNewer('1.2.0', '1.2.0-dev.1.gabc1234')).toBe(true)
    // Dev build made after the 1.2.0 release commit is already newer
    expect(isNewer('1.2.0', '1.2.1-dev.16.g58bdd81')).toBe(false)
    expect(isNewer('1.1.2', '1.1.3-dev.15.ga5ba713')).toBe(false)
    expect(isNewer('1.2.0', '1.2.0-')).toBe(false)
    expect(isNewer('1.2.0', '1.2.0-dev/../x')).toBe(false)
  })

  it('compares numerically, not as text', () => {
    expect(isNewer('1.0.2', '1.0.1')).toBe(true)
    expect(isNewer('1.10.0', '1.9.9')).toBe(true)
    expect(isNewer('2.0.0', '1.99.99')).toBe(true)
    expect(isNewer('1.0.1', '1.0.1')).toBe(false)
    expect(isNewer('1.0.0', '1.0.1')).toBe(false)
    expect(isNewer('garbage', '1.0.0')).toBe(false)
  })
})

describe('parseLatestRelease', () => {
  it('reports a newer release with a link built from the version', () => {
    expect(parseLatestRelease({ tag_name: 'v1.2.0', html_url: 'https://evil.example.com' }, '1.0.1')).toEqual({
      current: '1.0.1',
      latest: '1.2.0',
      available: true,
      url: 'https://github.com/devenlia/linterm/releases/tag/v1.2.0'
    })
  })

  it('reports a newer release to a dev build', () => {
    expect(parseLatestRelease({ tag_name: 'v1.2.0' }, '1.1.3-dev.15.ga5ba713')).toMatchObject({ latest: '1.2.0', available: true })
    expect(parseLatestRelease({ tag_name: 'v1.2.0' }, '1.2.1-dev.16.g58bdd81').available).toBe(false)
  })

  it('reports no update for the same or an older version', () => {
    expect(parseLatestRelease({ tag_name: 'v1.0.1' }, '1.0.1').available).toBe(false)
    expect(parseLatestRelease({ tag_name: 'v0.9.0' }, '1.0.1').available).toBe(false)
  })

  it.each([null, {}, { tag_name: 5 }, { tag_name: 'nightly' }, { tag_name: 'dev' }, { tag_name: 'v1.0.0/../../x' }])('rejects unexpected data %j', (json) => {
    expect(() => parseLatestRelease(json, '1.0.0')).toThrow(/Unexpected response/)
  })
})

describe('fetchLatestRelease', () => {
  const answer =
    (body: string, status = 200): FetchFn =>
    async () =>
      new Response(body, { status })

  it('asks the GitHub API with a generic client name only', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = []
    const fetchFn: FetchFn = async (url, init) => {
      calls.push({ url, headers: init.headers })
      return new Response(JSON.stringify({ tag_name: 'v2.0.0' }))
    }
    const info = await fetchLatestRelease(fetchFn, '1.0.1')
    expect(info.available).toBe(true)
    expect(calls).toEqual([{ url: RELEASES_API_URL, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LinTerm-update-check' } }])
  })

  it('reports HTTP errors', async () => {
    await expect(fetchLatestRelease(answer('rate limited', 403), '1.0.0')).rejects.toThrow(/HTTP 403/)
  })

  it('reports network errors', async () => {
    const failing: FetchFn = async () => {
      throw new Error('getaddrinfo ENOTFOUND api.github.com')
    }
    await expect(fetchLatestRelease(failing, '1.0.0')).rejects.toThrow(/could not be reached: getaddrinfo ENOTFOUND/)
  })

  it('rejects invalid and oversized answers', async () => {
    await expect(fetchLatestRelease(answer('<html>'), '1.0.0')).rejects.toThrow(/Unexpected response/)
    await expect(fetchLatestRelease(answer(JSON.stringify({ tag_name: 'v9.0.0', pad: 'x'.repeat(2 * 1024 * 1024) })), '1.0.0')).rejects.toThrow(
      /Unexpected response/
    )
  })
})

describe('setting updateCheck', () => {
  it('is "ask" for new installations and for settings files from older versions', () => {
    expect(SettingsSchema.parse({}).updateCheck).toBe('ask')
    expect(SettingsSchema.parse({ theme: 'dark', confirmQuit: false }).updateCheck).toBe('ask')
    expect(SettingsSchema.parse({ updateCheck: 'yes please' }).updateCheck).toBe('ask')
  })

  it('keeps the decision of the user', () => {
    expect(SettingsSchema.parse({ updateCheck: 'on' }).updateCheck).toBe('on')
    expect(SettingsSchema.parse({ updateCheck: 'off' }).updateCheck).toBe('off')
  })
})
