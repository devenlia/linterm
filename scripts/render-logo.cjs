// Rendert build/logo.svg zu PNG-Icons (läuft mit Electron: `npx electron scripts/render-logo.cjs`).
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const svg = fs.readFileSync(path.join(root, 'build/logo.svg'), 'utf8')
const targets = [
  ['build/icon.png', 1024],
  ['resources/icon.png', 512],
  ['src/renderer/src/assets/logo.png', 256],
  // Linux-Icon-Theme (hicolor) kennt nur diese Größen → alle mitliefern
  ...[16, 22, 24, 32, 48, 64, 128, 256, 512].map((n) => [`build/icons/${n}x${n}.png`, n])
]

app.disableHardwareAcceleration()
app.on('window-all-closed', () => undefined) // nicht nach dem ersten Bild beenden
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  try {
  for (const [file, size] of targets) {
    const win = new BrowserWindow({ width: size, height: size, useContentSize: true, show: false, transparent: true, frame: false, backgroundColor: '#00000000', webPreferences: { offscreen: true } })
    const html = `<html><body style="margin:0;overflow:hidden;background:transparent">${svg.replace('width="1024" height="1024"', `width="${size}" height="${size}" style="display:block"`)}</body></html>`
    const tmp = path.join(require('node:os').tmpdir(), `linterm-logo-${size}.html`)
    fs.writeFileSync(tmp, html)
    await win.loadFile(tmp)
    fs.unlinkSync(tmp)
    await new Promise((r) => setTimeout(r, 300))
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), img.resize({ width: size, height: size }).toPNG())
    win.destroy()
    console.log('geschrieben:', file)
  }
  } catch (err) {
    console.error(err)
    process.exitCode = 1
  }
  app.quit()
})
