// Selects the versions of the documentation that the site offers.

/**
 * One entry per minor version, newest first, each with its newest release tag.
 * Only plain release tags (`v1.3.0`) count, not `dev` or pre-releases.
 *
 * @param {string[]} tags
 * @returns {{ id: string, tag: string }[]}
 */
export function newestTagPerMinor(tags) {
  const releases = tags
    .map((tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag))
    .filter((m) => m !== null)
    .map((m) => ({ tag: m[0], parts: [Number(m[1]), Number(m[2]), Number(m[3])] }))
    .sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2])
  const minors = new Map()
  for (const { tag, parts } of releases) {
    const id = `${parts[0]}.${parts[1]}`
    if (!minors.has(id)) minors.set(id, tag)
  }
  return [...minors].map(([id, tag]) => ({ id, tag }))
}

/**
 * Entries of the version menu: the latest release at the root of the site, the development
 * version under `dev/` and older versions under `<major>.<minor>/`.
 *
 * @param {string[]} ids Minor versions with documentation, newest first
 * @param {string} root Path of the site, for example `/linterm/`
 */
export function menuEntries(ids, root) {
  const dev = { id: 'dev', label: 'Development version', base: `${root}dev/`, kind: 'dev' }
  const [latest, ...old] = ids
  if (latest === undefined) return [dev]
  return [
    { id: latest, label: `${latest} (latest release)`, base: root, kind: 'latest' },
    dev,
    ...old.map((id) => ({ id, label: id, base: `${root}${id}/`, kind: 'old' }))
  ]
}
