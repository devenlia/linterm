// Nach dem Paketieren (electron-builder „afterPack“), vor dem Erstellen der ZIP/DMG.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

/** Programm im PATH suchen */
function which(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, name)
    if (dir && fs.existsSync(p)) return p
  }
  return null
}

/** Alle Dateien mit diesem Namen unterhalb von dir */
function findAll(dir, name, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) findAll(p, name, out)
    else if (e.name === name) out.push(p)
  }
  return out
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)

  // 1) node-pty startet Shells über „spawn-helper“ – muss ausführbar sein (geht beim Entpacken von npm verloren)
  for (const f of findAll(path.join(app, 'Contents', 'Resources'), 'spawn-helper')) fs.chmodSync(f, 0o755)

  // 2) Ad-hoc-Signatur: Apple Silicon startet nur signierte Programme.
  //    Mit Developer-ID-Zertifikat (CSC_LINK) signiert electron-builder danach richtig – dann hier nichts tun.
  if (process.env.CSC_LINK) return
  if (process.platform === 'darwin') {
    console.log('  • ad-hoc signature with codesign')
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
    return
  }
  const rcodesign = process.env.RCODESIGN || which('rcodesign')
  if (!rcodesign) {
    console.warn('  • macOS-App NICHT signiert (rcodesign nicht gefunden) – startet auf Apple Silicon nur nach manuellem Signieren')
    return
  }
  console.log(`  • ad-hoc-Signatur mit ${rcodesign}`)
  execFileSync(rcodesign, ['sign', app], { stdio: 'inherit' })
}
