// Builds the whole documentation site into docs/.vitepress/dist: the latest release at the root,
// the development version (this checkout) under dev/ and older versions under <major>.<minor>/.
//
// The release tag is the frozen documentation of a version. To correct it later, create the branch
// docs/<major>.<minor> from the newest tag of that version; it is then built instead of the tag.
// Needs the full git history with all tags.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { menuEntries, newestTagPerMinor } from './versions.mjs'

const ROOT = '/linterm/'
const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const configDir = join(docsDir, '.vitepress')
const dist = join(configDir, 'dist')
// Inside docs/, so that the checkouts find docs/node_modules
const checkouts = join(docsDir, '.versions')
const vitepress = join(docsDir, 'node_modules', 'vitepress', 'bin', 'vitepress.js')

const git = (...args) => execFileSync('git', args, { cwd: docsDir, encoding: 'utf8' }).trim()
const succeeds = (...args) => {
  try {
    execFileSync('git', args, { cwd: docsDir, stdio: 'ignore' })
    return true
  } catch {
    return false // The exit code is the answer
  }
}

/** The correction branch of a version if there is one that contains its newest release, else the tag */
function sourceOf({ id, tag }) {
  const branch = `refs/remotes/origin/docs/${id}`
  if (!succeeds('rev-parse', '--verify', '--quiet', branch)) return tag
  if (succeeds('merge-base', '--is-ancestor', tag, branch)) return branch
  console.warn(`Ignoring branch docs/${id}: it does not contain ${tag}.`)
  return tag
}

function build(source, version, versions) {
  console.log(`\nBuilding ${version.label} at ${version.base}`)
  const outDir = join(dist, relative(ROOT, version.base))
  execFileSync(process.execPath, [vitepress, 'build', source, '--outDir', outDir], {
    cwd: docsDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      DOCS_VERSION: version.id,
      DOCS_VERSIONS: JSON.stringify(versions),
      DOCS_FALLBACK_SIDEBAR: join(docsDir, 'sidebar.json')
    }
  })
}

function removeCheckouts() {
  if (!existsSync(checkouts)) return
  for (const name of readdirSync(checkouts)) git('worktree', 'remove', '--force', join(checkouts, name))
  rmSync(checkouts, { recursive: true, force: true })
}

// Versions before 1.3 have no documentation site
const releases = newestTagPerMinor(git('tag', '--list').split('\n'))
  .map((r) => ({ id: r.id, ref: sourceOf(r) }))
  .filter((r) => succeeds('cat-file', '-e', `${r.ref}:docs/index.md`))
if (releases.length === 0) throw new Error('No release with documentation found. Fetch all tags first: git fetch --tags')

const versions = menuEntries(
  releases.map((r) => r.id),
  ROOT
)

rmSync(dist, { recursive: true, force: true })
removeCheckouts()
mkdirSync(checkouts)
try {
  // The latest release comes first: its output folder contains those of the other versions
  for (const version of versions) {
    if (version.kind === 'dev') {
      build(docsDir, version, versions)
      continue
    }
    const { ref } = releases.find((r) => r.id === version.id)
    const checkout = join(checkouts, version.id)
    // A worktree instead of an export, because the "last updated" dates come from the git history
    git('worktree', 'add', '--detach', checkout, ref)
    const source = join(checkout, 'docs')
    rmSync(join(source, '.vitepress'), { recursive: true, force: true })
    cpSync(configDir, join(source, '.vitepress'), {
      recursive: true,
      filter: (path) => path !== dist && path !== join(configDir, 'cache')
    })
    build(source, version, versions)
  }
} finally {
  removeCheckouts()
}
