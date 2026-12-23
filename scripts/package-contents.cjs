// Checks what electron-builder put into app.asar. A small mistake in the "files" lists of electron-builder.yml
// is enough to ship the whole project folder (sources, tests, docs), and nothing else would notice it.

/** Everything the packaged app needs at the top level of app.asar */
const ALLOWED = ['node_modules', 'out', 'package.json', 'resources']

/**
 * Top-level entries of app.asar that do not belong into the package.
 * @param {string[]} entries names at the top level of the archive
 */
function unexpectedEntries(entries) {
  return entries.filter((name) => !ALLOWED.includes(name)).sort()
}

module.exports = { unexpectedEntries }
