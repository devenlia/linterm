import { app } from 'electron'
import pkg from '../../package.json'
import { startApp } from './app'

// Windows: use the AppUserModelID that the installer writes into its shortcuts (electron-builder
// appId), so the window always belongs to the pinned taskbar icon, however LinTerm was started.
if (process.platform === 'win32') app.setAppUserModelId('com.devenlia.linterm')

startApp({ name: pkg.productName, version: pkg.version })
