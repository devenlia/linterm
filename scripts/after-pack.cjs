// Runs after packaging (electron-builder "afterPack") and before the ZIP, DMG and installers are created.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { getRawHeader } = require('@electron/asar')
const { fusesFor } = require('./fuses.cjs')
const { unexpectedEntries } = require('./package-contents.cjs')

/** Finds a program in the PATH */
function which(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, name)
    if (dir && fs.existsSync(p)) return p
  }
  return null
}

/** All files with this name below dir */
function findAll(dir, name, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) findAll(p, name, out)
    else if (e.name === name) out.push(p)
  }
  return out
}

exports.default = async function afterPack(context) {
  checkContents(context)
  // Fuses first: changing the binary invalidates a signature, and the app is signed below or by electron-builder
  await flipFuses(context)
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)

  // 1) node-pty starts shells through "spawn-helper", which npm unpacks without the executable bit
  for (const f of findAll(path.join(app, 'Contents', 'Resources'), 'spawn-helper')) fs.chmodSync(f, 0o755)

  // 2) Ad-hoc signature, because Apple Silicon only starts signed programs.
  //    With a Developer ID certificate (CSC_LINK), electron-builder signs the app afterwards.
  if (process.env.CSC_LINK) return
  if (process.platform === 'darwin') {
    console.log('  • ad-hoc signature with codesign')
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
    return
  }
  const rcodesign = process.env.RCODESIGN || which('rcodesign')
  if (!rcodesign) {
    console.warn('  • macOS app NOT signed (rcodesign not found); it only starts on Apple Silicon after it is signed by hand')
    return
  }
  console.log(`  • ad-hoc signature with ${rcodesign}`)
  execFileSync(rcodesign, ['sign', app], { stdio: 'inherit' })
}

/** Stops the build if files that do not belong to the app were packaged */
function checkContents(context) {
  const archive = path.join(context.packager.getResourcesDir(context.appOutDir), 'app.asar')
  const unexpected = unexpectedEntries(Object.keys(getRawHeader(archive).header.files))
  if (unexpected.length > 0) throw new Error(`app.asar contains files that do not belong to the app: ${unexpected.join(', ')}. Check "files" in electron-builder.yml.`)
}

/** Electron fuses for the platform (scripts/fuses.cjs); LINTERM_NO_FUSES=1 leaves them as they are, for e2e tests of the packaged app */
async function flipFuses(context) {
  if (process.env.LINTERM_NO_FUSES === '1') {
    console.warn('  • Electron fuses left unchanged (LINTERM_NO_FUSES=1); do not ship this build')
    return
  }
  const config = await context.packager.generateFuseConfig(fusesFor(context.electronPlatformName))
  await context.packager.addElectronFuses(context, config)
}
