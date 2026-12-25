import { join } from 'node:path'
import { app, BrowserWindow, Menu, nativeTheme, safeStorage, screen, session, shell } from 'electron'
import { DEFAULT_SETTINGS, SettingsSchema, SessionsFileSchema, DEFAULT_SESSIONS_FILE, WindowStateSchema } from '@shared/types'
import { ensureUniqueIds } from '@shared/tree'
import { DEFAULT_WORKSPACE_FILE, WorkspaceFileSchema } from '@shared/workspace'
import { ActionsFileSchema, DEFAULT_ACTIONS_FILE } from '@shared/actions'
import { resolveLocale, setLocale } from '@shared/i18n'
import { keyringName } from '@shared/keyring'
import { JsonFile } from './store/JsonFile'
import { Secrets, type MasterPasswordPrompt } from './store/Secrets'
import type { VaultState } from '@shared/types'
import { KnownHosts, type HostKeyRules } from './ssh/KnownHosts'
import type { OpenSocket } from './net/connectTcp'
import { registerIpc } from './ipc'
import type { ActivityListener } from './activity'
import { allowAll, isBlocked, type Policy } from './policy'
import { applyPolicy } from '@shared/policy'
import { titleBarOverlay } from './windowStyle'
import { appLog, logger } from './log/AppLog'
import { errorFields } from '@shared/appLog'
import { release } from 'node:os'

const log = logger('app')

/** What the entry point (index.ts) passes in */
export interface AppInfo {
  /** Title of the window */
  name: string
  version: string
  /** Restrictions set by an administrator; without it, everything is allowed */
  policy?: Policy
  /** Host keys approved by an administrator */
  hostKeyRules?: HostKeyRules
  /** Receives what the user does on other computers, e.g. for a record of connections. LinTerm does not use it. */
  onActivity?: ActivityListener
  /** Another way to servers than direct connections, e.g. a gateway */
  openSocket?: OpenSocket
}

/** Starts the application: one instance per user data folder, services, window and IPC. */
export function startApp(info: AppInfo): void {
  // For tests: own data folder from an environment variable
  if (process.env.LINTERM_USER_DATA) app.setPath('userData', process.env.LINTERM_USER_DATA)

  // Observe crashes without changing how they are handled
  process.on('uncaughtExceptionMonitor', (err) => {
    log.error('Uncaught exception in the main process', errorFields(err, true))
  })
  process.on('unhandledRejection', (reason) => {
    log.error('Unhandled promise rejection in the main process', errorFields(reason, true))
    console.error('Unhandled promise rejection:', reason)
  })

  if (!app.requestSingleInstanceLock()) {
    app.quit()
  } else {
    void main(info)
  }
}

async function main(info: AppInfo): Promise<void> {
  await app.whenReady()
  // Without languages, Chromium does not download a spelling dictionary from a Google server at the first
  // start. `spellcheck: false` of the window only turns off the check itself, not the download.
  session.defaultSession.setSpellCheckerLanguages([])
  Menu.setApplicationMenu(process.platform === 'darwin' ? macMenu() : null)

  const dir = app.getPath('userData')
  const sessionsFile = new JsonFile(join(dir, 'sessions.json'), SessionsFileSchema, () => structuredClone(DEFAULT_SESSIONS_FILE))
  const settingsFile = new JsonFile(join(dir, 'settings.json'), SettingsSchema, () => ({ ...DEFAULT_SETTINGS }))
  const workspaceFile = new JsonFile(join(dir, 'workspace.json'), WorkspaceFileSchema, () => structuredClone(DEFAULT_WORKSPACE_FILE))
  const windowFile = new JsonFile(join(dir, 'window.json'), WindowStateSchema, () => WindowStateSchema.parse({}))
  // Set by registerIpc once the window exists
  const vaultHooks: { prompt: MasterPasswordPrompt; changed: (state: VaultState) => void } = {
    prompt: () => Promise.resolve({ action: 'cancel' }),
    changed: () => undefined
  }
  const policy = info.policy ?? allowAll
  // The settings in effect, and those of the user as they are saved
  const userSettings = { current: await settingsFile.load() }
  const settings = { current: applyPolicy(userSettings.current, policy.state()) }
  appLog.init(join(dir, 'logs'), settings.current.appLogLevel)
  log.info('LinTerm started', {
    version: info.version,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    osRelease: release(),
    locale: app.getLocale(),
    level: settings.current.appLogLevel
  })
  const secrets = new Secrets(
    join(dir, 'secrets.json'),
    {
      available: () =>
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
      backend: () => keyringName(process.platform, process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : ''),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b)
    },
    {
      prompt: (request) => vaultHooks.prompt(request),
      onChange: (state) => vaultHooks.changed(state),
      autoLockMinutes: () => settings.current.masterPasswordAutoLock,
      allowed: () => !isBlocked(policy, 'savedPasswords')
    }
  )
  const knownHosts = new KnownHosts(join(dir, 'known_hosts.json'), info.hostKeyRules)
  const actionsFile = new JsonFile(join(dir, 'actions.json'), ActionsFileSchema, () => structuredClone(DEFAULT_ACTIONS_FILE))

  // Session-Daten einmal laden und im Speicher halten (Quelle für SSH-Verbindungen).
  const initial = await sessionsFile.load()
  const sessions = { current: { ...initial, tree: ensureUniqueIds(initial.tree) } }

  setLocale(resolveLocale(settings.current.language, app.getLocale()))
  const actions = { current: await actionsFile.load() }
  const winState = await windowFile.load()
  const win = createWindow(winState, info.name)

  registerIpc({ win, version: info.version, policy, sessionsFile, sessions, settingsFile, userSettings, settings, workspaceFile, actionsFile, actions, secrets, vaultHooks, knownHosts, openSocket: info.openSocket, onActivity: info.onActivity })
  // Scale of the user interface; applied after every load because a reload resets it
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(settings.current.uiScale / 100))

  let saveTimer: NodeJS.Timeout | null = null
  const writeWindowState = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    // The size in full screen is not the size to restore
    if (win.isDestroyed() || win.isFullScreen()) return
    const maximized = win.isMaximized()
    const b = maximized ? win.getNormalBounds() : win.getBounds()
    windowFile.save({ ...b, maximized }).catch((err: unknown) => log.warn('The window position could not be saved', errorFields(err)))
  }
  const saveWindowState = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(writeWindowState, 400)
  }
  win.on('resize', saveWindowState)
  win.on('move', saveWindowState)
  win.on('maximize', saveWindowState)
  win.on('unmaximize', saveWindowState)
  // A change of size or position right before closing is still saved
  win.on('close', () => {
    if (saveTimer) writeWindowState()
  })

  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('child-process-gone', (_e, details) => {
    log.warn('A helper process ended unexpectedly', { kind: details.type, reason: details.reason, exitCode: details.exitCode })
  })
  // Files still being written (e.g. a change made right before closing the window) are finished
  // before the process exits, at most for a few seconds
  let quitLogged = false
  let filesWritten = false
  app.on('will-quit', (e) => {
    if (!quitLogged) log.info('LinTerm is quitting')
    quitLogged = true
    if (filesWritten || !JsonFile.writing()) return
    e.preventDefault()
    const timeout = new Promise<void>((done) => setTimeout(done, 5000))
    void Promise.race([JsonFile.whenIdle(), timeout]).finally(() => {
      filesWritten = true
      app.quit()
    })
  })
  app.on('quit', () => appLog.close())
}

function createWindow(state: ReturnType<typeof WindowStateSchema.parse>, title: string): BrowserWindow {
  const isMac = process.platform === 'darwin'
  let { x, y } = state
  // Fenster nicht außerhalb des sichtbaren Bereichs öffnen (z. B. Monitor abgesteckt).
  if (x !== undefined && y !== undefined) {
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      return x! >= a.x - 50 && y! >= a.y - 50 && x! < a.x + a.width - 100 && y! < a.y + a.height - 100
    })
    if (!visible) x = y = undefined
  }

  const win = new BrowserWindow({
    x,
    y,
    width: state.width,
    height: state.height,
    minWidth: 720,
    minHeight: 460,
    show: false,
    // Fensterknöpfe kommen immer vom Betriebssystem:
    // macOS → echte Ampeln, Windows → native Knöpfe als Overlay, Linux → Titelleiste des Fenstermanagers.
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 14 } }
      : process.platform === 'win32'
        ? { titleBarStyle: 'hidden' as const, titleBarOverlay: titleBarOverlay(nativeTheme.shouldUseDarkColors) }
        : { frame: true }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12161b' : '#eef1f4',
    title,
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // HTML fullscreen only enables the keyboard lock for remote desktops and must not resize the window
      disableHtmlFullscreenWindowResize: true,
      additionalArguments: process.env.LINTERM_E2E ? ['--linterm-e2e'] : []
    }
  })
  if (state.maximized) win.maximize()
  win.once('ready-to-show', () => win.show())

  // Only for the app's own window: the clipboard for RDP (copy and paste with the remote computer),
  // the keyboard lock that sends system keys to a remote desktop (needs HTML fullscreen, see
  // rdpKeyboard.ts) and the list of installed fonts for the terminal font selection
  const own = (url: string): boolean => url.startsWith('file://') || (!!process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))
  const allowed = (permission: string): boolean =>
    permission === 'clipboard-read' ||
    permission === 'clipboard-sanitized-write' ||
    permission === 'local-fonts' ||
    permission === 'keyboardLock' ||
    permission === 'fullscreen'
  win.webContents.session.setPermissionRequestHandler((wc, permission, cb) => {
    cb(wc === win.webContents && own(wc.getURL()) && allowed(permission))
  })
  win.webContents.session.setPermissionCheckHandler((wc, permission) => !!wc && wc === win.webContents && allowed(permission))

  // Links nie im App-Fenster öffnen, sondern im Browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

function macMenu(): Menu {
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ])
}
