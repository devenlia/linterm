import { app, clipboard, dialog, ipcMain, nativeTheme, net, powerMonitor, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { MONITOR_COMMAND, parseStats, type MonitorCounters } from '@shared/monitor'
import { IPC, type DesktopFiles, type SessionImportData, type StreamOpened } from '@shared/api'
import { fetchLatestRelease, RELEASES_API_URL, type UpdateInfo } from '@shared/update'
import {
  ACTION_SECRET_PREFIX,
  actionPlatform,
  actionSecretIds,
  ActionsFileSchema,
  builtinVars,
  MAX_PARAM_VALUE,
  PARAM_NAME,
  withoutSecretDefaults,
  type ActionsFile,
  isRequired,
  missingParamsError,
  runVars
} from '@shared/actions'
import { desktopFiles, desktopFolderName } from '@shared/remoting'
import { allSessions, folderPath } from '@shared/tree'
import {
  buildExport,
  exportFileName,
  IMPORT_MAX_BYTES,
  parseExport,
  serializeExport,
  type ParseError
} from '@shared/sessionTransfer'
import { decodeText, detectFormat, parseForeign } from '@shared/sessionImporters'
import { isUntrustedShared, parseSharedId, sharedIdPrefix, SharedOpSchema } from '@shared/sharedSessions'
import { isOneOffId, oneOffSession } from '@shared/oneOff'
import { WorkspaceFileSchema, type WorkspaceFile } from '@shared/workspace'
import { applyRdpToken, normalizeRdpToken, rdpTokenFormatFor } from '@shared/rdpToken'
import {
  agentKeySecretId,
  ConnectOverrideSchema,
  credentialSecretId,
  defaultKeySecretId,
  defaultUsernameFor,
  hasHost,
  resolveLogin,
  SessionsFileSchema,
  SettingsObjectSchema,
  SettingsSchema,
  KeyGenerateRequestSchema,
  type KeyInfo,
  type PublicKeyInfo,
  type RdpPrepared,
  type Result,
  type MasterPasswordResponse,
  type PromptRequest,
  type PromptResponse,
  type SessionsFile,
  type TreeNode,
  type SessionNode,
  type Settings
} from '@shared/types'
import type { JsonFile } from './store/JsonFile'
import { isBlocked, isChannelBlocked, type Policy } from './policy'
import { applyPolicy, sessionLogMode, withoutPolicyValues } from '@shared/policy'
import { WrongMasterPassword } from './store/vault'
import { SharedSessions } from './store/SharedSessions'
import { StartCommandTrust } from './store/StartCommandTrust'
import type { MasterPasswordPrompt, Secrets } from './store/Secrets'
import type { VaultState } from '@shared/types'
import { verifyHostKey, type KnownHosts } from './ssh/KnownHosts'
import { ActivityReporter, type ActivityListener, type ActivityTarget, type FileOperation } from './activity'
import type { OpenSocket } from './net/connectTcp'
import { generateKey, newKeyDefaults, readPublicKey } from './ssh/keyFiles'
import { agentStatus, checkPassphrase, defaultKeyPaths, findLocalKeys, inspectKey } from './ssh/agent'
import { expandHome, SshManager } from './ssh/SshManager'
import { editorCommand, LocalEdits } from './sftp/LocalEdits'
import { listLocal, makeLocalDir, renameLocal, trashLocal } from './sftp/LocalFiles'
import { SftpService } from './sftp/SftpService'
import { CONFLICT_DECISIONS, SYNC_ACTIONS } from '@shared/files'
import { SudoError, SudoFs } from './sftp/SudoFs'
import { RdpProxy } from './rdp/RdpProxy'
import { RdpFileSaver } from './rdp/RdpFileSaver'
import { RDP_NAME_MAX, RDP_SAVE_CHUNK_MAX, RDP_SAVE_DEPTH_MAX } from '@shared/rdpFiles'
import { LocalTerminals } from './local/LocalTerminals'
import { VncProxy } from './vnc/VncProxy'
import { StreamTerminals } from './stream/StreamTerminals'
import { SerialConnection } from './serial/SerialConnection'
import { describeSerialError, SerialPorts } from './serial/SerialPorts'
import { TelnetConnection } from './telnet/TelnetConnection'
import {
  DEFAULT_SERIAL_OPTIONS,
  DEFAULT_TERMINAL_INPUT,
  isSerialPath,
  portLabel,
  resolvePort,
  SERIAL_PATH_MAX,
  SerialOptionsSchema,
  type SerialOptions
} from '@shared/serial'
import { detectShells } from './local/shells'
import { SHELL_ID_MAX } from '@shared/shells'
import { ActionRunner, readActionFiles } from './actions/ActionRunner'
import { ActionSecrets } from './actions/ActionSecrets'
import { RemotingRunner, type RemotingLogin } from './actions/RemotingRunner'
import { TerminalEditor } from './ssh/TerminalEditor'
import { EDITOR_PATH_MAX } from '@shared/editor'
import { exec as execChild } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join, posix } from 'node:path'
import { homedir, hostname, userInfo } from 'node:os'
import { sessionLogEnabled } from '@shared/sessionLog'
import { PasswordPromptTracker } from '@shared/passwordPrompt'
import { SessionLogger } from './log/SessionLogger'
import { titleBarOverlay } from './windowStyle'
import { resolveLocale, setLocale, t } from '@shared/i18n'
import {
  errorFields,
  exportLogFileName,
  knownValuesOfTree,
  levelEnabled,
  LogFieldsSchema,
  LogLevelSchema,
  LogMessageSchema,
  LogScopeSchema,
  redactLogText,
  Redactor,
  settingsSummary,
  consoleErrorLevel,
  failedRequest,
  SLOW_REQUEST_MS,
  type KnownValue
} from '@shared/appLog'
import { appLog, logger as makeLogger } from './log/AppLog'
import { PowerLog, type PowerEvent } from './log/PowerLog'
import { release } from 'node:os'

const log = makeLogger('app')
const ipcLog = makeLogger('ipc')
const sshLog = makeLogger('ssh')
const rdpLog = makeLogger('rdp')
const StreamSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('serial'), path: z.string().max(SERIAL_PATH_MAX).refine(isSerialPath), options: SerialOptionsSchema })
])
const vncLog = makeLogger('vnc')
const streamLog = makeLogger('stream')
const promptLog = makeLogger('prompt')

interface Deps {
  win: BrowserWindow
  /** Version of the application */
  version: string
  /** Restrictions set by an administrator */
  policy: Policy
  sessionsFile: JsonFile<SessionsFile>
  sessions: { current: SessionsFile }
  settingsFile: JsonFile<Settings>
  /** Settings of the user as saved; `settings` are the ones in effect, with the values of the policy */
  userSettings: { current: Settings }
  settings: { current: Settings }
  workspaceFile: JsonFile<WorkspaceFile>
  actionsFile: JsonFile<ActionsFile>
  actions: { current: ActionsFile }
  secrets: Secrets
  /** Set here: how the master password is requested and state changes are reported */
  vaultHooks: { prompt: MasterPasswordPrompt; changed: (state: VaultState) => void }
  knownHosts: KnownHosts
  openSocket?: OpenSocket
  onActivity?: ActivityListener
}

const Str = z.string().max(100_000)
const Id = z.string().min(1).max(200)
const ParamName = z.string().regex(PARAM_NAME)
const ParamValues = z.record(ParamName, z.string().max(MAX_PARAM_VALUE)).refine((r) => Object.keys(r).length <= 30)
const Dim = z.number().int().min(1).max(10_000)
const PromptResponseSchema: z.ZodType<PromptResponse> = z.union([
  z.object({ ok: z.literal(false) }),
  z.object({
    ok: z.literal(true),
    value: z.string().max(10_000).optional(),
    values: z.array(z.string().max(10_000)).max(50).optional(),
    save: z.boolean().optional(),
    token: z.string().max(256).optional()
  })
])

function importErrorText(error: ParseError): string {
  switch (error) {
    case 'invalidJson':
    case 'notAnExport':
      return t('The file is not a LinTerm session export.')
    case 'newerVersion':
      return t('The file was created by a newer version of LinTerm. Update LinTerm to import it.')
    case 'tooLarge':
      return t('The file is too large to import.')
    case 'invalidContent':
      return t('The file contains invalid session data and was not imported.')
  }
}

/** A Result with ok: false (failures that the renderer shows to the user) */
function isFailure(value: unknown): value is { ok: false; error: string } {
  return typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === false && typeof (value as { error?: unknown }).error === 'string'
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** How long closing a connection waits for unfinished files to be removed */
const CLEANUP_LIMIT_MS = 2000

export function registerIpc(deps: Deps): void {
  const { win } = deps
  const send = (channel: string, ...args: unknown[]): void => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
  }

  /** Nur Nachrichten aus unserem eigenen Fenster akzeptieren. */
  const fromOurWindow = (e: IpcMainInvokeEvent | Electron.IpcMainEvent): boolean =>
    !win.isDestroyed() && e.sender === win.webContents

  function handle<A extends z.ZodTypeAny[]>(
    channel: string,
    schemas: [...A],
    fn: (...args: { [K in keyof A]: z.infer<A[K]> }) => unknown
  ): void {
    ipcMain.handle(channel, async (e, ...raw: unknown[]) => {
      if (!fromOurWindow(e)) {
        ipcLog.warn('A request from an unknown sender was rejected', { channel })
        throw new Error('Unknown sender')
      }
      const started = Date.now()
      try {
        const args = schemas.map((s, i) => s.parse(raw[i])) as { [K in keyof A]: z.infer<A[K]> }
        if (isChannelBlocked(deps.policy, channel)) return { ok: false, error: t('This function was turned off by your administrator.') }
        const result = await fn(...args)
        const durationMs = Date.now() - started
        if (isFailure(result)) {
          const { level, msg } = failedRequest(channel, result.error, { cancelled: t('Cancelled'), notConnected: t('Not connected.') })
          ipcLog[level](msg, { channel, error: result.error })
        } else if (durationMs >= SLOW_REQUEST_MS) ipcLog.debug('Slow request handled', { channel, durationMs })
        return result
      } catch (err) {
        ipcLog.error('A request ended with an error', { channel, ...errorFields(err) })
        throw err
      }
    })
  }

  function on<A extends z.ZodTypeAny[]>(
    channel: string,
    schemas: [...A],
    fn: (...args: { [K in keyof A]: z.infer<A[K]> }) => void
  ): void {
    ipcMain.on(channel, (e, ...raw: unknown[]) => {
      if (!fromOurWindow(e)) return
      const parsed = schemas.map((s, i) => s.safeParse(raw[i]))
      if (parsed.some((r) => !r.success)) {
        ipcLog.warn('A message with invalid arguments was ignored', { channel })
        return
      }
      if (isChannelBlocked(deps.policy, channel)) return
      fn(...(parsed.map((r) => r.data) as { [K in keyof A]: z.infer<A[K]> }))
    })
  }

  /* ---------------- App / Fenster / Zwischenablage ---------------- */

  // Version aus package.json (app.getVersion() liefert im Entwicklungsmodus die Electron-Version)
  handle(IPC.appVersion, [], () => deps.version)
  handle(IPC.openExternal, [Str], async (url) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  })
  // GPU resources (e.g. the terminal glyph textures) may be invalid after sleep; let the renderer redraw
  const powerLog = new PowerLog(log, () => ({ sshCount: ssh.openCount, rdpCount: rdpProxy.openCount }))
  const onPower = (event: PowerEvent, redraw: boolean) => (): void => {
    powerLog.record(event)
    if (redraw) send(IPC.appResumed)
  }
  const suspended = onPower('suspend', false)
  const resumed = onPower('resume', true)
  const locked = onPower('lock-screen', false)
  const unlocked = onPower('unlock-screen', true)
  powerMonitor.on('suspend', suspended)
  powerMonitor.on('resume', resumed)
  powerMonitor.on('lock-screen', locked)
  powerMonitor.on('unlock-screen', unlocked)
  win.once('closed', () => {
    powerMonitor.off('suspend', suspended)
    powerMonitor.off('resume', resumed)
    powerMonitor.off('lock-screen', locked)
    powerMonitor.off('unlock-screen', unlocked)
  })
  // Update check: only the end-to-end tests may point it at a local test server
  const updateUrl = (process.env.LINTERM_E2E && process.env.LINTERM_UPDATE_URL) || RELEASES_API_URL
  handle(IPC.updateCheck, [], async (): Promise<Result<UpdateInfo>> => {
    if (deps.policy.state().settings.updateCheck === 'off') return { ok: false, error: t('This function was turned off by your administrator.') }
    try {
      return { ok: true, value: await fetchLatestRelease((url, init) => net.fetch(url, init), deps.version, updateUrl) }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  on(IPC.winClose, [], () => win.close())
  // Full screen for the sessions (the renderer hides its own controls meanwhile)
  handle(IPC.winSetFullScreen, [z.boolean()], async (on) => {
    if (win.isFullScreen() === on) return on
    const changed = new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        win.off('enter-full-screen', done)
        win.off('leave-full-screen', done)
        resolve()
      }
      // Some window managers ignore the request: do not wait forever (the animation on macOS takes about a second)
      const timer = setTimeout(done, 3000)
      if (on) win.once('enter-full-screen', done)
      else win.once('leave-full-screen', done)
    })
    win.setFullScreen(on)
    await changed
    return win.isFullScreen()
  })
  handle(IPC.winIsFullScreen, [], () => win.isFullScreen())
  const enterFullScreen = (): void => send(IPC.winFullScreenChanged, true)
  const leaveFullScreen = (): void => send(IPC.winFullScreenChanged, false)
  win.on('enter-full-screen', enterFullScreen)
  win.on('leave-full-screen', leaveFullScreen)
  // Native Fensterelemente (Titelleiste, Knöpfe, Dialoge) passend zum Erscheinungsbild der App
  on(IPC.winSetTheme, [z.enum(['system', 'light', 'dark'])], (theme) => {
    nativeTheme.themeSource = theme
    if (process.platform === 'win32' && !win.isDestroyed()) {
      win.setTitleBarOverlay(titleBarOverlay(nativeTheme.shouldUseDarkColors))
    }
  })

  // 'selection' = primäre Auswahl (nur Linux kennt sie; sonst normale Zwischenablage)
  const ClipKind = z.enum(['clipboard', 'selection']).optional()
  const board = (kind?: 'clipboard' | 'selection'): Electron.Clipboard =>
    kind === 'selection' && process.platform === 'linux' && clipboard.selection ? clipboard.selection : clipboard
  handle(IPC.clipRead, [ClipKind], (kind) => board(kind).readText())
  handle(IPC.clipWrite, [z.string().max(50_000_000), ClipKind], (text, kind) => board(kind).writeText(text))
  // For the remote desktop clipboard, which polls it while the window has the focus
  handle(IPC.clipReadRich, [], async () => {
    const text = await clipboard.readText()
    if (!text || !(await clipboard.has('text/html'))) return { text, html: '' }
    const [item] = await clipboard.read()
    return { text, html: item?.types.includes('text/html') ? await (await item.getType('text/html')).text() : '' }
  })

  /* ---------------- Sessions / Einstellungen ---------------- */

  handle(IPC.sessionsLoad, [], () => deps.sessions.current)
  handle(IPC.sessionsSave, [z.unknown()], async (raw) => {
    const parsed = SessionsFileSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: t('Invalid session data') }
    deps.sessions.current = parsed.data
    try {
      await deps.sessionsFile.save(parsed.data)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: t('Saving failed: {msg}', { msg: errorText(err) }) }
    }
  })

  handle(IPC.sessionsExport, [z.string().min(1).max(200).nullable()], async (folderId) => {
    const defaults = { ssh: defaultUsernameFor(deps.settings.current, 'ssh'), rdp: defaultUsernameFor(deps.settings.current, 'rdp') }
    // Folders of shared files (prefixed IDs) are exported from that file; its top-level folder exports the whole file
    const ref = folderId ? parseSharedId(folderId) : null
    const source = ref ? (shared.findTree(ref.sourceId) ?? []) : deps.sessions.current.tree
    const file = buildExport(source, ref ? ref.node : folderId, defaults)
    if (!file) return { ok: false, error: t('The folder no longer exists.') }
    const folder = ref && !ref.node ? (shared.views().find((v) => v.id === ref.sourceId)?.name ?? null) : folderId === null ? null : (file.tree[0]?.name ?? null)
    const res = await dialog.showSaveDialog(win, {
      title: t('Export sessions'),
      defaultPath: join(app.getPath('documents'), exportFileName(folder)),
      filters: [{ name: t('LinTerm sessions'), extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return null
    try {
      await writeFile(res.filePath, serializeExport(file), 'utf8')
      activity.report({ kind: 'sessionExport', sessions: allSessions(file.tree).length })
      return { ok: true, value: { path: res.filePath } }
    } catch (err) {
      return { ok: false, error: t('The file could not be saved: {msg}', { msg: errorText(err) }) }
    }
  })
  /** Reads one file for an import: a LinTerm export or a supported file of another program */
  async function readImportFile(path: string): Promise<Result<{ tree: TreeNode[]; unsupported: number }>> {
    const name = basename(path)
    let bytes: Buffer
    try {
      if ((await stat(path)).size > IMPORT_MAX_BYTES) return { ok: false, error: `${name}: ${importErrorText('tooLarge')}` }
      bytes = await readFile(path)
    } catch (err) {
      return { ok: false, error: t('The file could not be read: {msg}', { msg: errorText(err) }) }
    }
    const text = decodeText(bytes)
    if (/^\s*\{/.test(text)) {
      const parsed = parseExport(text)
      if (!parsed.ok) return { ok: false, error: `${name}: ${importErrorText(parsed.error)}` }
      return { ok: true, value: { tree: parsed.tree, unsupported: 0 } }
    }
    const format = detectFormat(text, name)
    if (!format) return { ok: false, error: t('{file}: The file format is not supported.', { file: name }) }
    return { ok: true, value: parseForeign(format, text, name) }
  }

  async function readImportFiles(paths: string[]): Promise<Result<SessionImportData>> {
    const tree: TreeNode[] = []
    let unsupported = 0
    for (const path of paths) {
      const r = await readImportFile(path)
      if (!r.ok) return r
      tree.push(...r.value.tree)
      unsupported += r.value.unsupported
    }
    if (tree.length === 0) return { ok: false, error: t('The selected files contain no sessions that can be imported.') }
    return { ok: true, value: { fileNames: paths.map((p) => basename(p)), tree, unsupported } }
  }

  handle(IPC.sessionsImport, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Import sessions'),
      defaultPath: app.getPath('documents'),
      filters: [
        { name: t('Supported files'), extensions: ['json', 'reg', 'mxtsessions', 'rdp', 'remmina'] },
        { name: t('All files'), extensions: ['*'] }
      ],
      properties: ['openFile', 'multiSelections', 'showHiddenFiles']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return readImportFiles(res.filePaths.slice(0, 500))
  })
  handle(IPC.sessionsImportSshConfig, [], async () => {
    const path = join(homedir(), '.ssh', 'config')
    try {
      await stat(path)
    } catch {
      return { ok: false, error: t('No SSH configuration was found at {path}.', { path }) }
    }
    return readImportFiles([path])
  })

  /* ---------------- Shared session files ---------------- */

  const shared = new SharedSessions(join(app.getPath('userData'), 'shared-cache'), (views) => send(IPC.sharedChanged, views))
  void shared.setSources(deps.settings.current.sharedSources)
  /** Start commands of shared sessions that the user allowed */
  const startCommands = new StartCommandTrust(join(app.getPath('userData'), 'trusted_commands.json'))
  win.on('focus', () => void shared.refresh())
  win.on('closed', () => shared.stop())

  /** Session by ID, personal or from a shared file (prefixed ID; saved passwords use the same ID) */
  const findSession = (id: string): SessionNode | undefined => {
    if (isOneOffId(id)) return oneOffSession(id)
    const ref = parseSharedId(id)
    if (!ref) return allSessions(deps.sessions.current.tree).find((s) => s.id === id)
    if (!ref.node) return undefined
    const node = allSessions(shared.findTree(ref.sourceId) ?? []).find((s) => s.id === ref.node)
    return node ? { ...node, id } : undefined
  }

  /** Folder names of a session in the session list; shared sessions start with the name of their file */
  const sessionFolder = (id: string): string[] => {
    const ref = parseSharedId(id)
    if (!ref) return folderPath(deps.sessions.current.tree, id)
    if (!ref.node) return []
    const source = shared.views().find((v) => v.id === ref.sourceId)
    return [source?.name ?? '', ...folderPath(shared.findTree(ref.sourceId) ?? [], ref.node)]
  }

  handle(IPC.sharedList, [], () => shared.views())
  handle(IPC.sharedRefresh, [], () => shared.refresh())
  handle(IPC.sharedApply, [z.string().max(64), SharedOpSchema], (sourceId, op) => shared.apply(sourceId, op))
  handle(IPC.sharedPickFile, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select shared session file'),
      filters: [
        { name: t('LinTerm sessions'), extensions: ['json'] },
        { name: t('All files'), extensions: ['*'] }
      ],
      properties: ['openFile']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  handle(IPC.sharedCreateFile, [], async (): Promise<Result<string> | null> => {
    const res = await dialog.showSaveDialog(win, {
      title: t('Create shared session file'),
      defaultPath: 'shared.linterm-sessions.json',
      filters: [{ name: t('LinTerm sessions'), extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return null
    try {
      await SharedSessions.create(res.filePath)
      return { ok: true, value: res.filePath }
    } catch (err) {
      const exists = (err as NodeJS.ErrnoException).code === 'EEXIST'
      return {
        ok: false,
        error: exists
          ? t('The file already exists. Add it with “Add file …” instead.')
          : t('The file could not be saved: {msg}', { msg: errorText(err) })
      }
    }
  })

  handle(IPC.settingsLoad, [], () => deps.settings.current)
  handle(IPC.policyState, [], () => deps.policy.state())
  deps.policy.onChange(() => {
    log.info('The restrictions set by the administrator changed')
    activateSettings(deps.userSettings.current)
    // Sudo mode ends at once; the saved passwords are locked so that none stays in memory
    if (isBlocked(deps.policy, 'sudoMode')) sudoPasswords.clear()
    if (isBlocked(deps.policy, 'savedPasswords')) deps.secrets.lock()
    // Files opened in a local program are no longer uploaded
    if (isBlocked(deps.policy, 'fileTransfer')) void localEdits.close()
    send(IPC.policyChanged, deps.policy.state())
  })
  // Saves run one after another: a save waits for secrets to be removed, and a newer one must not be overtaken by it
  let settingsQueue: Promise<unknown> = Promise.resolve()
  handle(IPC.settingsSave, [z.unknown()], (raw) => {
    const run = settingsQueue.then(() => saveSettings(raw))
    settingsQueue = run.catch(() => undefined) // the caller gets the result; the queue must go on
    return run
  })
  /** Puts the settings of the user into effect, together with the values of the policy */
  const activateSettings = (own: Settings): void => {
    const next = applyPolicy(own, deps.policy.state())
    const autoLockChanged = next.masterPasswordAutoLock !== deps.settings.current.masterPasswordAutoLock
    const scaleChanged = next.uiScale !== deps.settings.current.uiScale
    deps.userSettings.current = own
    deps.settings.current = next
    if (autoLockChanged) deps.secrets.touch()
    if (scaleChanged) deps.win.webContents.setZoomFactor(next.uiScale / 100)
    setLocale(resolveLocale(next.language, app.getLocale()))
    void shared.setSources(next.sharedSources)
  }
  const saveSettings = async (raw: unknown): Promise<Result> => {
    try {
      const parsed = SettingsSchema.parse(raw)
      if (parsed.appLogLevel !== deps.settings.current.appLogLevel) {
        // Written with the old level when the new one leaves out info entries, so the change is in the log
        const after = levelEnabled(parsed.appLogLevel, 'info')
        if (!after) log.info('Log level changed', { level: parsed.appLogLevel })
        appLog.setLevel(parsed.appLogLevel)
        if (after) log.info('Log level changed', { level: parsed.appLogLevel })
      }
      const before = deps.userSettings.current
      const own = withoutPolicyValues(parsed, before, deps.policy.state())
      // Passwords of deleted credential profiles are removed with them
      const removedProfiles = before.credentials.filter((c) => !own.credentials.some((n) => n.id === c.id))
      for (const c of removedProfiles) await deps.secrets.remove(credentialSecretId(c.id))
      // Allowed start commands of removed shared files are forgotten; a file added again asks again
      const removedSources = before.sharedSources.filter((x) => !own.sharedSources.some((n) => n.id === x.id))
      for (const x of removedSources) await startCommands.forgetPrefix(sharedIdPrefix(x.id))
      activateSettings(own)
      await deps.settingsFile.save(own)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  }

  /* ---------------- Open tabs and recently used sessions ---------------- */

  handle(IPC.workspaceLoad, [], () => deps.workspaceFile.load())
  handle(IPC.workspaceSave, [WorkspaceFileSchema], async (data): Promise<Result> => {
    try {
      await deps.workspaceFile.save(data)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: t('Saving failed: {msg}', { msg: errorText(err) }) }
    }
  })

  /* ---------------- Passwörter ---------------- */

  const SecretKind = z.enum(['password', 'passphrase'])
  handle(IPC.secretsInfo, [], () => deps.secrets.info())
  handle(IPC.secretsHas, [Id], (id) => deps.secrets.has(id))
  handle(IPC.secretsSet, [Id, SecretKind, z.string().max(10_000)], async (id, kind, value) => {
    try {
      await deps.secrets.set(id, kind, value)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  handle(IPC.secretsRemove, [Id, SecretKind.optional()], async (id, kind) => {
    try {
      await deps.secrets.remove(id, kind)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })

  handle(IPC.secretsRemoveByPrefix, [z.string().regex(/^shared:[A-Za-z0-9-]{1,64}:$/)], async (prefix) => {
    try {
      await deps.secrets.removeByPrefix(prefix)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })

  /* ---------------- Master password ---------------- */

  const MasterPassword = z.string().min(1).max(1024)
  const pendingVaultPrompts = new Map<string, (r: MasterPasswordResponse) => void>()
  const MasterPasswordResponseSchema: z.ZodType<MasterPasswordResponse> = z.union([
    z.object({ action: z.literal('cancel') }),
    z.object({ action: z.literal('reset') }),
    z.object({ action: z.literal('submit'), password: MasterPassword })
  ])
  deps.vaultHooks.prompt = (request) =>
    new Promise<MasterPasswordResponse>((resolve) => {
      if (win.isDestroyed()) return resolve({ action: 'cancel' })
      const requestId = crypto.randomUUID()
      pendingVaultPrompts.set(requestId, resolve)
      send(IPC.vaultPrompt, { requestId, request })
    })
  deps.vaultHooks.changed = (state) => {
    log.info('Saved passwords changed state', { state })
    send(IPC.vaultChanged, state)
  }
  on(IPC.vaultPromptReply, [Id, MasterPasswordResponseSchema], (requestId, response) => {
    const resolve = pendingVaultPrompts.get(requestId)
    if (!resolve) return
    pendingVaultPrompts.delete(requestId)
    resolve(response)
  })
  const vaultAction = async (fn: () => Promise<void> | void): Promise<Result> => {
    try {
      await fn()
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: err instanceof WrongMasterPassword ? t('Incorrect master password.') : errorText(err) }
    }
  }
  handle(IPC.vaultStatus, [], () => deps.secrets.status())
  handle(IPC.vaultSetup, [MasterPassword], (master) => vaultAction(() => deps.secrets.setup(master)))
  handle(IPC.vaultChange, [MasterPassword, MasterPassword], (oldMaster, newMaster) =>
    vaultAction(() => deps.secrets.change(oldMaster, newMaster))
  )
  // Once per app start: a reloaded window does not ask again
  let startUnlockDone = false
  handle(IPC.vaultUnlockAtStart, [], async () => {
    if (startUnlockDone) return
    startUnlockDone = true
    if (deps.settings.current.masterPasswordAtStart && deps.secrets.info().available) await deps.secrets.unlockAtStart()
  })
  handle(IPC.vaultLock, [], () => deps.secrets.lock())
  handle(IPC.vaultReset, [], () => vaultAction(() => deps.secrets.reset()))

  // Verwaiste Einträge (gelöschte Sessions/Schlüssel) beim Start aufräumen.
  void deps.secrets
    .prune(
      new Set([
        ...allSessions(deps.sessions.current.tree).map((s) => s.id),
        ...deps.settings.current.agentKeys.map((k) => agentKeySecretId(k.id)),
        ...defaultKeyPaths().map(defaultKeySecretId),
        ...deps.settings.current.credentials.map((c) => credentialSecretId(c.id)),
        ...actionSecretIds(deps.actions.current.actions)
      ]),
      // Shared files may not be loaded yet; passwords of their sessions are kept while the file is configured
      [...deps.settings.current.sharedSources, ...deps.userSettings.current.sharedSources].map((s) => sharedIdPrefix(s.id))
    )
    .catch(() => undefined)

  /* ---------------- SSH-Agent & Schlüssel ---------------- */

  handle(IPC.agentStatus, [], () => agentStatus(deps.settings.current))
  handle(IPC.agentInspectKey, [z.string().min(1).max(4096)], async (path): Promise<Result<KeyInfo>> => {
    try {
      return { ok: true, value: await inspectKey(path) }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  handle(IPC.agentSavePassphrase, [Id, z.string().min(1).max(4096), z.string().max(10_000)], async (keyId, path, passphrase): Promise<Result> => {
    try {
      if (!(await checkPassphrase(path, passphrase))) return { ok: false, error: t('Incorrect passphrase.') }
      if (!deps.secrets.info().available) return { ok: true, value: undefined }
      await deps.secrets.set(agentKeySecretId(keyId), 'passphrase', passphrase)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  handle(IPC.agentFindLocalKeys, [], () => findLocalKeys())
  handle(IPC.agentNewKeyDefaults, [], () => newKeyDefaults())
  handle(IPC.agentGenerateKey, [KeyGenerateRequestSchema], async (req): Promise<Result<string>> => {
    try {
      return { ok: true, value: await generateKey(req) }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  handle(IPC.agentPublicKey, [z.string().min(1).max(4096), z.string().max(10_000).optional()], async (path, passphrase): Promise<Result<PublicKeyInfo | null>> => {
    try {
      return { ok: true, value: await readPublicKey(path, passphrase) }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })

  /* ---------------- Dialoge ---------------- */

  handle(IPC.pickNewKeyFile, [z.string().max(4096)], async (path) => {
    const res = await dialog.showSaveDialog(win, { title: t('Save SSH key'), defaultPath: expandHome(path), properties: ['showHiddenFiles', 'createDirectory'] })
    return res.canceled || !res.filePath ? null : res.filePath
  })

  handle(IPC.pickKeyFile, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select private SSH key'),
      defaultPath: `${app.getPath('home')}/.ssh`,
      properties: ['openFile', 'showHiddenFiles']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  handle(IPC.pickDirectory, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select destination folder'),
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  handle(IPC.pickFiles, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Upload files'),
      properties: ['openFile', 'multiSelections']
    })
    return res.canceled ? null : res.filePaths
  })

  /* ---------------- SSH ---------------- */

  const pendingPrompts = new Map<string, (r: PromptResponse) => void>()

  /** Rückfrage an die Oberfläche (Host-Schlüssel, Passwort …); `signal` bricht sie ab. */
  const promptUser = (connId: string, request: PromptRequest, signal: AbortSignal): Promise<PromptResponse> => {
    if (request.kind === 'hostKey') {
      if (request.approved) promptLog.warn('The host key is not approved; the connection is refused', { connId, host: request.host, port: request.port, keyType: request.keyType })
      if (request.previousFingerprint) promptLog.warn('The host key changed; the user is asked', { connId, host: request.host, port: request.port, keyType: request.keyType })
      else promptLog.info('Unknown host key; the user is asked', { connId, host: request.host, port: request.port, keyType: request.keyType })
    } else {
      promptLog.debug('Asking the user', { connId, kind: request.kind, retry: 'retry' in request ? request.retry : null })
    }
    return askUser(connId, request, signal)
  }
  const askUser = (connId: string, request: PromptRequest, signal: AbortSignal): Promise<PromptResponse> =>
    new Promise<PromptResponse>((resolve) => {
      if (win.isDestroyed() || signal.aborted) return resolve({ ok: false })
      const requestId = crypto.randomUUID()
      pendingPrompts.set(requestId, resolve)
      signal.addEventListener(
        'abort',
        () => {
          if (!pendingPrompts.delete(requestId)) return
          send(IPC.sshPromptCancel, requestId)
          resolve({ ok: false })
        },
        { once: true }
      )
      send(IPC.sshPrompt, { requestId, connId, request })
    })

  /* ---------------- Session logs ---------------- */

  const logger = new SessionLogger({
    getSettings: () => deps.settings.current,
    defaultDir: join(app.getPath('userData'), 'session-logs'),
    onError: (paneId, message) => {
      makeLogger('session-log').warn('A session log could not be written', { paneId, error: message })
      send(IPC.sessionLogError, paneId, message)
    }
  })
  handle(IPC.sessionLogDefaultDir, [], () => join(app.getPath('userData'), 'session-logs'))
  handle(IPC.sessionLogPickDir, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select folder for session logs'),
      defaultPath: logger.dir(),
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  handle(IPC.sessionLogOpenDir, [], async (): Promise<Result> => {
    const dir = logger.dir()
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      const error = await shell.openPath(dir)
      return error ? { ok: false, error } : { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  // Keep the end of the logs: finish writing before the app quits (at most a few seconds)
  let logsFlushed = false
  app.on('will-quit', (e) => {
    if (logsFlushed || !logger.active) return
    e.preventDefault()
    const timeout = new Promise<void>((done) => setTimeout(done, 3000))
    void Promise.race([logger.stopAll(), timeout]).finally(() => {
      logsFlushed = true
      app.quit()
    })
  })

  /* ---------------- Application log ---------------- */

  on(IPC.appLogWrite, [LogLevelSchema, LogScopeSchema, LogMessageSchema, LogFieldsSchema.optional()], (level, scope, msg, data) =>
    appLog.write(level, scope, msg, data)
  )
  handle(IPC.appLogDir, [], () => appLog.dir ?? '')
  handle(IPC.appLogOpenDir, [], async (): Promise<Result> => {
    const dir = appLog.dir
    if (!dir) return { ok: false, error: t('The log folder is not available.') }
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      const error = await shell.openPath(dir)
      return error ? { ok: false, error } : { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })

  /** Values that are private wherever they appear in the logs: sessions, settings, this computer */
  const knownPrivateValues = async (): Promise<KnownValue[]> => {
    const s = deps.settings.current
    const values: KnownValue[] = knownValuesOfTree(deps.sessions.current.tree)
    for (const view of shared.views()) {
      values.push(...knownValuesOfTree(view.tree), { category: 'name', value: view.name }, { category: 'path', value: view.path })
    }
    values.push(
      ...s.credentials.flatMap((c): KnownValue[] => [
        { category: 'user', value: c.username },
        { category: 'name', value: c.name },
        { category: 'host', value: c.domain }
      ]),
      { category: 'path', value: s.sessionLogDir },
      { category: 'path', value: s.agentSocket },
      ...s.agentKeys.flatMap((k): KnownValue[] => [
        { category: 'path', value: k.path },
        { category: 'name', value: k.label },
        { category: 'fingerprint', value: k.fingerprint }
      ]),
      ...s.sharedSources.flatMap((x): KnownValue[] => [
        { category: 'path', value: x.path },
        { category: 'name', value: x.name }
      ]),
      ...(await deps.knownHosts.entries()).flatMap((h): KnownValue[] => [
        { category: 'host', value: h.host },
        { category: 'fingerprint', value: h.fingerprint }
      ]),
      { category: 'host', value: hostname() },
      { category: 'path', value: homedir() },
      { category: 'path', value: app.getPath('userData') }
    )
    try {
      values.push({ category: 'user', value: userInfo().username })
    } catch {
      /* no user name on this system: nothing to redact */
    }
    return values
  }

  /** File of the last export, shown in the file manager on request */
  let lastExport: string | null = null
  handle(IPC.appLogExport, [], async (): Promise<Result<{ path: string }> | null> => {
    const res = await dialog.showSaveDialog(win, {
      title: t('Export redacted logs'),
      defaultPath: join(app.getPath('documents'), exportLogFileName(new Date())),
      filters: [{ name: t('Log files'), extensions: ['log'] }]
    })
    if (res.canceled || !res.filePath) return null
    try {
      const { lines, dropped } = redactLogText(appLog.readAll(), new Redactor(await knownPrivateValues()))
      // First line: what the logs come from, without anything private
      const header = {
        linterm: deps.version,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        platform: process.platform,
        arch: process.arch,
        osRelease: release(),
        exported: new Date().toISOString(),
        redacted: true,
        droppedLines: dropped,
        settings: settingsSummary(deps.settings.current, SettingsObjectSchema.shape)
      }
      await writeFile(res.filePath, [JSON.stringify(header), ...lines].join('\n') + '\n', 'utf8')
      log.info('Redacted logs exported', { count: lines.length })
      lastExport = res.filePath
      return { ok: true, value: { path: res.filePath } }
    } catch (err) {
      return { ok: false, error: t('The file could not be saved: {msg}', { msg: errorText(err) }) }
    }
  })
  handle(IPC.appLogShowExported, [], () => {
    if (lastExport) shell.showItemInFolder(lastExport)
  })

  /* Problems of the window */
  const uiLog = makeLogger('renderer')
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') uiLog[consoleErrorLevel(e.message)]('Error in the window', { message: e.message, source: e.sourceId, line: e.lineNumber })
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    uiLog.error('The window process ended unexpectedly', { reason: details.reason, exitCode: details.exitCode })
  })
  win.webContents.on('unresponsive', () => uiLog.warn('The window is not responding'))
  win.webContents.on('responsive', () => uiLog.info('The window is responding again'))
  win.webContents.on('preload-error', (_e, _path, err) => uiLog.error('The preload script failed', errorFields(err, true)))
  win.webContents.on('did-fail-load', (_e, code, description) => uiLog.error('The window could not be loaded', { code: String(code), error: description }))

  /* Password prompts shown in SSH terminal panes (heuristic, only decides when "Send saved password" is offered) */
  const passwordPrompts = new Map<string, PasswordPromptTracker>()
  const passwordPromptState = (paneId: string, active: boolean | null): void => {
    if (active !== null) send(IPC.sshPasswordPrompt, paneId, active)
  }

  /* Reports for the application that started LinTerm; without a listener, nothing happens */
  const activity = new ActivityReporter(deps.onActivity, (err) => log.error('An activity could not be reported', errorFields(err)))
  /** Target of a connection to a session, with the username it signs in with */
  const activityTarget = (session: SessionNode, username = resolveLogin(deps.settings.current, session.config).username): ActivityTarget => {
    const { protocol, host, port } = session.config
    return { protocol, host, port, username, session: isOneOffId(session.id) ? '' : session.name }
  }
  const sshActivityTarget = (connId: string): ActivityTarget | undefined => {
    const target = ssh.targetOf(connId)
    if (!target) return undefined
    const { protocol, host, port, username, sessionId, name } = target
    return { protocol, host, port, username, session: isOneOffId(sessionId) ? '' : name }
  }

  const ssh = new SshManager({
    getSession: async (id) => findSession(id),
    startCommands,
    getSettings: () => deps.settings.current,
    secrets: deps.secrets,
    knownHosts: deps.knownHosts,
    openSocket: deps.openSocket,
    events: {
      status: (e) => {
        const target = ssh.targetOf(e.connId)
        const activityOf = sshActivityTarget(e.connId)
        const cancelled = e.status === 'error' && e.message === t('Cancelled')
        if (e.status === 'ready' && activityOf) activity.connected(e.connId, activityOf)
        else if (e.status === 'error' && activityOf && !cancelled) activity.failed(e.connId, activityOf, e.message ?? '')
        else if (e.status === 'closed') activity.disconnected(e.connId, e.message)
        const fields = { connId: e.connId, status: e.status, host: target?.host ?? null, port: target?.port ?? null }
        if (cancelled) sshLog.info('Connecting was cancelled by the user', fields)
        else if (e.status === 'error') sshLog.warn('Connection failed or was lost', { ...fields, error: e.message ?? null })
        // The start and the end are logged with more details elsewhere ("Connecting", "Connection ended")
        else sshLog[e.status === 'ready' ? 'info' : 'debug']('Connection status', fields)
        if (e.status !== 'ready') {
          logger.stopConnection(e.connId)
          sudoPasswords.delete(e.connId)
          actionSudo.delete(e.connId)
          sftp.connectionLost(e.connId)
        } else localEdits.retry(e.connId)
        send(IPC.sshStatus, e)
      },
      stage: (e) => {
        send(IPC.sshStage, e)
      },
      data: (paneId, data) => {
        logger.write(paneId, data)
        send(IPC.sshData, paneId, data)
        let tracker = passwordPrompts.get(paneId)
        if (!tracker) passwordPrompts.set(paneId, (tracker = new PasswordPromptTracker()))
        passwordPromptState(paneId, tracker.output(data))
      },
      shellClosed: (paneId) => {
        void logger.stop(paneId)
        passwordPrompts.delete(paneId)
        send(IPC.sshShellClosed, paneId)
      },
      prompt: (connId, request, signal) => promptUser(connId, request, signal)
    }
  })

  /* ---------------- RDP (IronRDP in der Oberfläche, Netzwerk über lokalen Proxy) ---------------- */

  const rdpProxy = new RdpProxy(undefined, deps.openSocket)
  /** Gewünschtes Speichern des Passworts – erst nach erfolgreicher Anmeldung */
  const rdpPendingSave = new Map<string, { sessionId: string; password: string; fromStore: boolean }>()
  /** Offene Rückfragen je Verbindung (werden beim Schließen des Tabs abgebrochen) */
  const rdpAborts = new Map<string, AbortController>()

  /** Targets of prepared connections, to report a refused sign-in */
  const rdpTargets = new Map<string, ActivityTarget>()

  handle(IPC.rdpPrepare, [Id, Id, z.boolean().optional()], async (connId, sessionId, retry): Promise<Result<RdpPrepared>> => {
    const session = findSession(sessionId)
    if (!session) return { ok: false, error: t('The session no longer exists.') }
    rdpAborts.get(connId)?.abort()
    const ctrl = new AbortController()
    rdpAborts.set(connId, ctrl)
    const c = session.config
    rdpLog.info('Preparing a remote desktop connection', { connId, host: c.host, port: c.port, retry: !!retry })
    // Sign-in on the logon screen of the server: the username only pre-fills it, no password is needed
    const serverLogon = c.rdpServerLogon === true
    const login = resolveLogin(deps.settings.current, c)
    let username = login.username
    if (!username && !serverLogon) {
      const r = await promptUser(connId, { kind: 'username', host: c.host }, ctrl.signal)
      if (!r.ok || !r.value?.trim()) return { ok: false, error: t('Cancelled') }
      username = r.value.trim()
    }
    // Two-factor token: asked on every connection, added to the username or password, never stored
    const tokenFormat = rdpTokenFormatFor(c, deps.settings.current)
    let twoFactorToken = ''
    // Saved password of the session, else of the credential profile (only if the username comes from that profile)
    const ownPassword = serverLogon || retry ? undefined : await deps.secrets.get(session.id, 'password')
    // Not for sessions of untrusted shared files: everyone who can write the file decides their host (see SshManager)
    const profileSecret =
      login.profile && username === login.profile.username && !isUntrustedShared(session.id, deps.settings.current.sharedSources)
        ? credentialSecretId(login.profile.id)
        : null
    let password =
      serverLogon ? '' : (ownPassword ?? (retry || !profileSecret ? undefined : await deps.secrets.get(profileSecret, 'password')))
    // With a token, a failed login does not prove that the stored password is wrong: keep it.
    // A profile password is kept too, other hosts may still accept it.
    const fromStore = ownPassword !== undefined && !serverLogon && !tokenFormat
    let save = false
    if (password === undefined) {
      const r = await promptUser(
        connId,
        { kind: 'password', host: c.host, username, canSave: deps.secrets.info().available, retry: !!retry, ...(tokenFormat ? { token: true } : {}) },
        ctrl.signal
      )
      if (!r.ok) return { ok: false, error: t('Cancelled') }
      password = r.value ?? ''
      save = !!r.save
      twoFactorToken = r.token ?? ''
    } else if (tokenFormat) {
      const r = await promptUser(connId, { kind: 'token', host: c.host, username }, ctrl.signal)
      if (!r.ok) return { ok: false, error: t('Cancelled') }
      twoFactorToken = r.token ?? ''
    }
    twoFactorToken = normalizeRdpToken(twoFactorToken)
    if (tokenFormat && !twoFactorToken) return { ok: false, error: t('No two-factor token was entered.') }
    rdpPendingSave.set(connId, { sessionId: session.id, password: save ? password : '', fromStore })
    const credentials = tokenFormat ? applyRdpToken({ username, password }, twoFactorToken, tokenFormat) : { username, password }
    const port = await rdpProxy.start()
    const target = activityTarget(session, username)
    rdpTargets.set(connId, target)
    const token = rdpProxy.issue({
      connId,
      host: c.host,
      port: c.port,
      verifyCertificate: (fp, subject) =>
        verifyHostKey(
          deps.knownHosts,
          { protocol: 'rdp', host: c.host, port: c.port, description: subject, fingerprint: fp },
          (request) => promptUser(connId, request, ctrl.signal)
        ),
      onError: (message) => {
        rdpLog.warn('Remote desktop connection error', { connId, error: message })
        activity.failed(connId, target, message)
        send(IPC.rdpError, connId, message)
      },
      onOpen: () => activity.connected(connId, target),
      onClose: (error) => activity.disconnected(connId, error)
    })
    return {
      ok: true,
      value: {
        proxyAddress: `ws://127.0.0.1:${port}`,
        token,
        destination: `${c.host.includes(':') ? `[${c.host}]` : c.host}:${c.port}`,
        username: credentials.username,
        password: credentials.password,
        domain: login.domain,
        serverLogon,
        twoFactor: tokenFormat !== null
      }
    }
  })
  on(IPC.rdpConnected, [Id], (connId) => {
    rdpLog.info('Remote desktop connected', { connId })
    const p = rdpPendingSave.get(connId)
    rdpPendingSave.delete(connId)
    if (p?.password && deps.secrets.info().available) void deps.secrets.set(p.sessionId, 'password', p.password).catch(() => undefined)
  })
  on(IPC.rdpAuthFailed, [Id], (connId) => {
    rdpLog.warn('Remote desktop sign-in failed', { connId })
    const target = rdpTargets.get(connId)
    if (target) activity.failed(connId, target, t('Login failed. Check the username and credentials.'))
    const p = rdpPendingSave.get(connId)
    rdpPendingSave.delete(connId)
    // Gespeichertes Passwort war falsch → vergessen, beim nächsten Mal fragen
    if (p?.fromStore) void deps.secrets.remove(p.sessionId, 'password').catch(() => undefined)
  })
  on(IPC.rdpClose, [Id], (connId) => {
    rdpLog.info('Remote desktop closed', { connId })
    rdpAborts.get(connId)?.abort()
    rdpAborts.delete(connId)
    rdpPendingSave.delete(connId)
    rdpTargets.delete(connId)
    rdpProxy.close(connId)
  })

  /* Files copied on the remote computer, saved into a folder the user selects */
  const rdpSaver = new RdpFileSaver()
  handle(IPC.rdpSaveBegin, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select destination folder'),
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory']
    })
    const folder = res.canceled ? undefined : res.filePaths[0]
    return folder ? { id: rdpSaver.begin(folder), folder } : null
  })
  handle(
    IPC.rdpSaveCreate,
    [Id, z.array(z.string().min(1).max(RDP_NAME_MAX)).min(1).max(RDP_SAVE_DEPTH_MAX), z.boolean()],
    (saveId, parts, directory) => rdpSaver.create(saveId, parts, directory)
  )
  handle(IPC.rdpSaveWrite, [Id, z.instanceof(Uint8Array).refine((d) => d.byteLength <= RDP_SAVE_CHUNK_MAX)], (fileId, data) =>
    rdpSaver.write(fileId, data)
  )
  handle(IPC.rdpSaveClose, [Id, z.boolean()], (fileId, ok) => rdpSaver.close(fileId, ok))
  handle(IPC.rdpSaveEnd, [Id], (saveId) => rdpSaver.end(saveId))
  handle(IPC.rdpOpenFolder, [Id], async (saveId) => {
    const folder = rdpSaver.folderOf(saveId)
    if (!folder) return
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
  })

  handle(IPC.sshConnect, [Id, Id, ConnectOverrideSchema.optional()], (connId, sessionId, override) => {
    const session = findSession(sessionId)
    sshLog.info('Connecting', {
      connId,
      // The name of a one-off connection is its target, which the export replaces only in the other fields
      session: isOneOffId(sessionId) ? null : (session?.name ?? null),
      host: session?.config.host ?? null,
      port: session?.config.port ?? null,
      method: override?.auth ?? session?.config.auth ?? null
    })
    return ssh.connect(connId, sessionId, override)
  })
  handle(IPC.sshDisconnect, [Id], async (connId) => {
    actionSudo.delete(connId)
    if (monitor?.connId === connId) stopMonitor()
    logger.stopConnection(connId)
    if (sftp.hasTransfers(connId) || localEdits.has(connId)) {
      // Unfinished files can only be removed while the connection is open; a server that does not answer must not delay this
      const cleanUp = localEdits.close(connId).then(() => sftp.closeConnection(connId))
      await Promise.race([cleanUp.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, CLEANUP_LIMIT_MS))])
    }
    sudoPasswords.delete(connId)
    ssh.disconnect(connId)
    activity.disconnected(connId)
  })
  handle(IPC.sshOpenShell, [Id, Id, Dim, Dim, z.boolean()], async (connId, paneId, cols, rows, runStartup) => {
    const alreadyOpen = logger.has(paneId)
    const res = await ssh.openShell(connId, paneId, cols, rows, runStartup)
    const target = res.ok && !alreadyOpen ? ssh.logTargetOf(connId) : undefined
    if (target && sessionLogEnabled(sessionLogMode(deps.policy.state(), target.session.config.sessionLog), deps.settings.current.sessionLog)) {
      logger.start(paneId, {
        connId,
        session: target.session.name || target.host,
        host: target.host,
        port: String(target.port),
        user: target.username
      })
    }
    return res
  })
  /* Lokale Terminals: gleiche Kanäle für Daten/Eingabe, Weiterleitung je Bereich */
  const local = new LocalTerminals({
    data: (paneId, data) => {
      logger.write(paneId, data)
      send(IPC.sshData, paneId, data)
    },
    exit: (paneId) => {
      void logger.stop(paneId)
      send(IPC.sshShellClosed, paneId)
    }
  })
  handle(IPC.localSpawn, [Id, Dim, Dim, z.string().max(SHELL_ID_MAX)], async (paneId, cols, rows, shellId) => {
    const alreadyOpen = local.has(paneId)
    const res = await local.spawn(paneId, cols, rows, shellId)
    if (res.ok && !alreadyOpen && deps.settings.current.sessionLogLocal) {
      let user = ''
      try {
        user = userInfo().username
      } catch {
        /* no user name on this system: the placeholder stays empty */
      }
      logger.start(paneId, { session: shellId || 'local', host: hostname(), port: '', user })
    }
    return res
  })
  handle(IPC.localShells, [], async () => (await detectShells()).map((d) => d.shell))

  /* ---------------- VNC (noVNC in the window, login and network here) ---------------- */

  const vncProxy = new VncProxy(undefined, deps.openSocket)
  /** Open questions per connection, cancelled when the tab is closed */
  const vncAborts = new Map<string, AbortController>()

  handle(IPC.vncConnect, [Id, Id], async (connId, sessionId): Promise<Result<{ url: string }>> => {
    const session = findSession(sessionId)
    if (!session) return { ok: false, error: t('The session no longer exists.') }
    const { host, port, username: sessionUser } = session.config
    vncLog.info('Connecting', { connId, host, port })
    vncAborts.get(connId)?.abort()
    const ctrl = new AbortController()
    vncAborts.set(connId, ctrl)
    let username = sessionUser.trim()
    let stored = await deps.secrets.get(session.id, 'password')
    /** Saved only after the server accepted it */
    let save: string | null = null
    try {
      const url = await vncProxy.connect({
        connId,
        onClose: () => activity.disconnected(connId),
        host,
        port,
        preferAccount: username !== '',
        login: async (kind, retry) => {
          save = null
          if (kind === 'account' && (!username || (retry && !sessionUser.trim()))) {
            const r = await promptUser(connId, { kind: 'username', host }, ctrl.signal)
            username = r.ok ? (r.value?.trim() ?? '') : ''
            if (!username) return null
          }
          const user = kind === 'account' ? username : ''
          const password = stored
          stored = undefined
          if (password !== undefined && !retry) return { username: user, password }
          const r = await promptUser(connId, { kind: 'password', host, username: user, canSave: deps.secrets.info().available, retry }, ctrl.signal)
          if (!r.ok) return null
          if (r.save) save = r.value ?? ''
          return { username: user, password: r.value ?? '' }
        }
      })
      activity.connected(connId, activityTarget(session, username))
      if (save) await deps.secrets.set(session.id, 'password', save).catch((err: unknown) => vncLog.warn('The password was not saved', errorFields(err)))
      return { ok: true, value: { url } }
    } catch (err) {
      const error = errorText(err)
      vncLog.warn('Connection failed', { connId, error })
      if (error !== t('Cancelled')) activity.failed(connId, activityTarget(session, username), error)
      return { ok: false, error }
    } finally {
      if (vncAborts.get(connId) === ctrl) vncAborts.delete(connId)
    }
  })
  on(IPC.vncClose, [Id], (connId) => {
    vncAborts.get(connId)?.abort()
    vncProxy.close(connId)
  })

  /* ---------------- Serial ports, Telnet and commands ---------------- */

  const serialPorts = new SerialPorts()
  const serialConnections = new Map<string, SerialConnection>()
  const streams = new StreamTerminals({
    data: (paneId, data) => {
      logger.write(paneId, data)
      send(IPC.sshData, paneId, data)
    },
    closed: (paneId, message) => {
      serialConnections.delete(paneId)
      void logger.stop(paneId)
      streamLog.info('Connection ended', { paneId, error: message ?? null })
      activity.disconnected(paneId, message)
      send(IPC.sshShellClosed, paneId, message)
    }
  })
  /** Open question whether a command may run, per connection */
  const streamAborts = new Map<string, AbortController>()

  /**
   * A command runs on this computer with the rights of the user. In untrusted shared files and imported sessions it was
   * written by someone else, so the user allows it before the first run and after every change.
   */
  const commandAllowed = async (connId: string, paneId: string, session: SessionNode, command: string): Promise<boolean> => {
    const shared = isUntrustedShared(session.id, deps.settings.current.sharedSources)
    if (!shared && !session.config.commandImported) return true
    const dir = session.config.startDir?.trim() ?? ''
    // The folder decides which files a command works on, so it is part of what was allowed
    const allowed = JSON.stringify([command, dir])
    const state = await startCommands.check(session.id, allowed).catch(() => 'unknown' as const)
    if (state === 'trusted') return true
    const ctrl = new AbortController()
    streamAborts.get(paneId)?.abort()
    streamAborts.set(paneId, ctrl)
    const res = await promptUser(connId, { kind: 'localCommand', command, dir, shared, changed: state === 'changed' }, ctrl.signal)
    if (streamAborts.get(paneId) === ctrl) streamAborts.delete(paneId)
    if (!res.ok) return false
    await startCommands.trust(session.id, allowed).catch(() => undefined)
    return true
  }

  const openSerial = async (paneId: string, path: string, options: SerialOptions): Promise<Result<StreamOpened>> => {
    const res = await streams.open(paneId, async (events) => {
      const connection = await SerialConnection.open(path, options, events)
      serialConnections.set(paneId, connection)
      return connection
    })
    return res.ok ? { ok: true, value: { serial: { path, options } } } : res
  }

  handle(IPC.streamOpen, [Id, Id, StreamSourceSchema, Dim, Dim], async (connId, paneId, source, cols, rows): Promise<Result<StreamOpened>> => {
    if (source.kind === 'serial') {
      // Without a session only ports that were detected on this computer
      if (!(await serialPorts.list()).some((p) => p.path === source.path)) {
        return { ok: false, error: await describeSerialError(new Error('no such file'), source.path) }
      }
      const res = await openSerial(paneId, source.path, source.options)
      if (res.ok && deps.settings.current.sessionLog) logger.start(paneId, { session: portLabel(source.path), host: portLabel(source.path), port: '', user: '' })
      return res
    }
    const session = findSession(source.sessionId)
    if (!session) return { ok: false, error: t('The session no longer exists.') }
    const c = session.config
    streamLog.info('Connecting', { connId, paneId, protocol: c.protocol, host: c.protocol === 'command' ? null : c.host, port: hasHost(c.protocol) ? c.port : null })
    let res: Result<StreamOpened>
    if (c.protocol === 'serial') {
      const path = resolvePort(c.serialDevice ? await serialPorts.list() : [], c.host, c.serialDevice)
      res = await openSerial(paneId, path, c.serial ?? DEFAULT_SERIAL_OPTIONS)
    } else if (c.protocol === 'telnet') {
      const input = c.telnetInput ?? DEFAULT_TERMINAL_INPUT
      const r = await streams.open(paneId, (events, signal) =>
        TelnetConnection.open({ host: c.host, port: c.port, raw: c.telnetRaw === true, input, keepaliveSec: c.keepaliveSec, cols, rows }, events, signal, deps.openSocket)
      )
      res = r.ok ? { ok: true, value: {} } : r
      if (r.ok) activity.connected(paneId, activityTarget(session, ''))
      else if (r.error !== t('Cancelled')) activity.failed(paneId, activityTarget(session, ''), r.error ?? '')
    } else if (c.protocol === 'command') {
      const command = c.command?.trim() ?? ''
      if (command && !(await commandAllowed(connId, paneId, session, command))) return { ok: false, error: t('Cancelled') }
      const r = await local.spawnCommand(paneId, cols, rows, command, c.startDir?.trim() ?? '')
      res = r.ok ? { ok: true, value: {} } : r
    } else return { ok: false, error: t('The session no longer exists.') }
    if (res.ok && sessionLogEnabled(sessionLogMode(deps.policy.state(), c.sessionLog), deps.settings.current.sessionLog)) {
      logger.start(paneId, { session: session.name || c.host, host: portLabel(c.host), port: hasHost(c.protocol) ? String(c.port) : '', user: '' })
    }
    return res
  })
  handle(IPC.serialList, [], () => serialPorts.list())
  /** Runs a change on an open serial port and turns errors into a result */
  const onSerial = async (paneId: string, fn: (c: SerialConnection) => Promise<void>): Promise<Result> => {
    const connection = serialConnections.get(paneId)
    if (!connection || !streams.has(paneId)) return { ok: false, error: t('Not connected.') }
    try {
      await fn(connection)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  }
  handle(IPC.serialUpdate, [Id, SerialOptionsSchema], (paneId, options) => onSerial(paneId, (c) => c.update(options)))
  handle(IPC.serialLines, [Id, z.boolean(), z.boolean()], (paneId, dtr, rts) => onSerial(paneId, (c) => c.setLines({ dtr, rts })))
  handle(IPC.serialBreak, [Id], (paneId) => onSerial(paneId, (c) => c.sendBreak()))

  on(IPC.sshCloseShell, [Id], (paneId) => {
    void logger.stop(paneId)
    passwordPrompts.delete(paneId)
    actionRunner.cancel(paneId)
    remoting.cancel(paneId)
    streamAborts.get(paneId)?.abort()
    serialConnections.delete(paneId)
    activity.disconnected(paneId)
    activity.actionEnded(paneId, null)
    if (local.has(paneId)) local.close(paneId)
    else if (streams.has(paneId)) streams.close(paneId)
    else ssh.closeShell(paneId)
  })
  on(IPC.sshWrite, [Id, z.string().max(50_000_000)], (paneId, data) => {
    if (local.has(paneId)) return local.write(paneId, data)
    if (streams.has(paneId)) return streams.write(paneId, data)
    if (remoting.has(paneId)) return remoting.write(paneId, data)
    const tracker = passwordPrompts.get(paneId)
    if (tracker) passwordPromptState(paneId, tracker.input())
    ssh.write(paneId, data)
  })
  on(IPC.sshResize, [Id, Dim, Dim], (paneId, cols, rows) =>
    local.has(paneId) ? local.resize(paneId, cols, rows) : streams.has(paneId) ? streams.resize(paneId, cols, rows) : ssh.resize(paneId, cols, rows)
  )
  on(IPC.sshPromptReply, [Id, PromptResponseSchema], (requestId, response) => {
    const resolve = pendingPrompts.get(requestId)
    if (!resolve) return
    pendingPrompts.delete(requestId)
    resolve(response)
  })

  /* ---------------- Aktionen ---------------- */

  /** sudo-Passwörter für Aktionen (nur im Speicher, solange die Verbindung besteht) */
  const actionSudo = new Map<string, string>()
  const actionRunner = new ActionRunner({
    ssh,
    prompt: (connId, request, signal) => promptUser(connId, request, signal),
    secrets: {
      available: () => deps.secrets.info().available,
      get: (sessionId) => deps.secrets.get(sessionId, 'sudo'),
      set: (sessionId, value) => deps.secrets.set(sessionId, 'sudo', value),
      remove: (sessionId) => deps.secrets.remove(sessionId, 'sudo')
    },
    memory: {
      // Ein im Dateibrowser schon eingegebenes sudo-Passwort mitverwenden
      get: (connId) => actionSudo.get(connId) ?? sudoPasswords.get(connId),
      set: (connId, password) => actionSudo.set(connId, password),
      delete: (connId) => actionSudo.delete(connId)
    },
    onExit: (paneId, code, signal) => {
      makeLogger('actions').info('Action ended', { paneId, exitCode: code, signal: signal ?? null })
      activity.actionEnded(paneId, code)
      send(IPC.actionsExit, paneId, code, signal)
    }
  })
  const findAction = (id: string) => deps.actions.current.actions.find((a) => a.id === id)
  const actionSecrets = new ActionSecrets({
    isSaved: (id) => deps.secrets.isSaved(id, 'password'),
    get: (id) => deps.secrets.get(id, 'password'),
    set: (id, value) => deps.secrets.set(id, 'password', value),
    remove: (id) => deps.secrets.remove(id, 'password')
  })

  handle(IPC.actionsLoad, [], () => deps.actions.current)
  handle(IPC.actionsSave, [z.unknown()], async (raw): Promise<Result> => {
    const parsed = ActionsFileSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: t('Invalid actions') }
    // Values of secret parameters never go into the actions file
    const data = withoutSecretDefaults(parsed.data)
    deps.actions.current = data
    try {
      await deps.actionsFile.save(data)
      // Saved values of removed actions or parameters (or parameters that are no longer secret)
      await deps.secrets.pruneByPrefix(ACTION_SECRET_PREFIX, new Set(actionSecretIds(data.actions)))
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: t('Saving failed: {msg}', { msg: errorText(err) }) }
    }
  })
  handle(IPC.actionsCheck, [Id], async (actionId): Promise<Result<{ files: number; bytes: number }>> => {
    const action = findAction(actionId)
    if (!action) return { ok: false, error: t('The action no longer exists.') }
    const r = await readActionFiles(action, false)
    if (!r.ok) return r
    return { ok: true, value: { files: r.value.length, bytes: r.value.reduce((n, f) => n + f.size, 0) } }
  })
  handle(
    IPC.actionsRun,
    [Id, Id, Id, ParamValues, Id.nullable(), Dim, Dim],
    async (connId, paneId, actionId, params, secretsToken, cols, rows): Promise<Result> => {
      const action = findAction(actionId)
      if (!action) return { ok: false, error: t('The action no longer exists.') }
      if (action.files.length > 0 && isBlocked(deps.policy, 'fileTransfer')) return { ok: false, error: t('File transfers were turned off by your administrator. This action has attached files and cannot run.') }
      const secrets = await actionSecrets.resolve(action, secretsToken)
      if (!secrets.ok) return secrets
      // Only interactive shells are logged
      void logger.stop(paneId)
      const sessionId = ssh.targetOf(connId)?.sessionId
      const folder = sessionId ? sessionFolder(sessionId) : []
      const res = await actionRunner.run({ connId, paneId, cols, rows, action, params, secrets: secrets.value, folder })
      const target = res.ok ? sshActivityTarget(connId) : undefined
      if (target) activity.actionStarted(paneId, target, action.name, connId)
      return res
    }
  )
  /* Windows actions: PowerShell Remoting (Windows clients only) or a copy on the remote desktop */
  const remoting = new RemotingRunner({
    powershell: () => {
      if (process.platform !== 'win32') return null
      return join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    },
    output: (paneId, data) => send(IPC.sshData, paneId, data),
    onExit: (paneId, code, signal) => {
      makeLogger('actions').info('Windows action ended', { paneId, exitCode: code, signal: signal ?? null })
      activity.actionEnded(paneId, code)
      send(IPC.actionsExit, paneId, code, signal)
    }
  })
  /** Sign-in for PowerShell Remoting: the login of the RDP session, its saved password, or a prompt */
  const remotingLogin = async (connId: string, session: SessionNode, signal: AbortSignal): Promise<Result<RemotingLogin>> => {
    const c = session.config
    const login = resolveLogin(deps.settings.current, c)
    // No username: the Windows account that runs LinTerm (single sign-on in a domain)
    if (!login.username) return { ok: true, value: { username: '', password: '' } }
    const username = login.domain ? `${login.domain}\\${login.username}` : login.username
    const own = await deps.secrets.get(session.id, 'password').catch(() => undefined)
    const fromProfile = own === undefined && login.profile && !isUntrustedShared(session.id, deps.settings.current.sharedSources) ? await deps.secrets.get(credentialSecretId(login.profile.id), 'password').catch(() => undefined) : undefined
    const stored = own ?? fromProfile
    if (stored !== undefined) return { ok: true, value: { username, password: stored } }
    const r = await promptUser(connId, { kind: 'password', host: c.host, username, canSave: deps.secrets.info().available, retry: false }, signal)
    if (!r.ok) return { ok: false, error: t('Cancelled') }
    const password = r.value ?? ''
    const save = !!r.save
    return {
      ok: true,
      value: {
        username,
        password,
        ...(save ? { onSuccess: () => void deps.secrets.set(session.id, 'password', password).catch(() => undefined) } : {})
      }
    }
  }
  handle(
    IPC.actionsRunRemoting,
    [Id, Id, Id, Id, ParamValues, Id.nullable()],
    async (connId, sessionId, paneId, actionId, params, secretsToken): Promise<Result> => {
      const action = findAction(actionId)
      if (!action) return { ok: false, error: t('The action no longer exists.') }
      if (actionPlatform(action) !== 'windows') return { ok: false, error: t('This action is not a Windows action.') }
      const session = findSession(sessionId)
      if (!session) return { ok: false, error: t('The session no longer exists.') }
      if (session.config.protocol !== 'rdp') return { ok: false, error: t('Windows actions run on remote desktop sessions only.') }
      if (action.files.length > 0 && isBlocked(deps.policy, 'fileTransfer')) return { ok: false, error: t('File transfers were turned off by your administrator. This action has attached files and cannot run.') }
      const secrets = await actionSecrets.resolve(action, secretsToken)
      if (!secrets.ok) return secrets
      const res = await remoting.run({
        paneId,
        action,
        params,
        secrets: secrets.value,
        folder: sessionFolder(sessionId),
        session: { id: sessionId, name: session.name, host: session.config.host },
        login: (signal) => remotingLogin(connId, session, signal)
      })
      if (res.ok) activity.actionStarted(paneId, activityTarget(session), action.name)
      return res
    }
  )
  handle(IPC.actionsDesktopFiles, [Id, Id, ParamValues], async (actionId, sessionId, params): Promise<Result<DesktopFiles>> => {
    const action = findAction(actionId)
    if (!action) return { ok: false, error: t('The action no longer exists.') }
    if (actionPlatform(action) !== 'windows') return { ok: false, error: t('This action is not a Windows action.') }
    if (action.files.length > 0 && isBlocked(deps.policy, 'fileTransfer')) return { ok: false, error: t('File transfers were turned off by your administrator. This action has attached files and cannot run.') }
    const missing = missingParamsError(action.params, params)
    if (missing) return { ok: false, error: missing }
    const session = findSession(sessionId)
    if (!session) return { ok: false, error: t('The session no longer exists.') }
    const files = await readActionFiles(action)
    if (!files.ok) return files
    const c = session.config
    const builtins = builtinVars({
      session: session.name,
      sessionId,
      folder: sessionFolder(sessionId),
      protocol: 'rdp',
      host: c.host,
      port: c.port,
      user: resolveLogin(deps.settings.current, c).username,
      action: action.name,
      workdir: '.'
    })
    // Secret values are never copied: the copied action asks for them when it starts on the remote desktop
    const vars = runVars(action.params.filter((p) => !p.secret), builtins, params, {})
    const secrets = action.params
      .filter((p) => p.secret)
      .map((p) => ({
        name: p.name,
        prompt: [p.label ? `${p.label} ($${p.name})` : `$${p.name}`, isRequired(p) ? '' : t('optional, leave empty to skip')].filter(Boolean).join(', '),
        required: isRequired(p)
      }))
    const messages = {
      intro: t('LinTerm action “{name}”: enter the secret values. The input is hidden and not saved.', { name: action.name }),
      required: t('A value is required.'),
      noConsole: t('The secret values cannot be entered, because the action does not run in a console window. Start it by double-clicking run.cmd.')
    }
    return {
      ok: true,
      value: {
        folder: desktopFolderName(action.name),
        files: [
          ...desktopFiles(action.script, vars, secrets, messages).map((f) => ({ name: f.name, data: new Uint8Array(Buffer.from(f.text, 'utf8')) })),
          ...files.value.map((f) => ({ name: f.name, data: new Uint8Array(f.data) }))
        ]
      }
    }
  })
  handle(IPC.actionsSavedSecrets, [Id], async (actionId): Promise<string[]> => {
    const action = findAction(actionId)
    return action ? actionSecrets.saved(action) : []
  })
  handle(
    IPC.actionsPrepareSecrets,
    [Id, ParamValues, z.array(ParamName).max(30)],
    async (actionId, values, save): Promise<Result<string | null>> => {
      const action = findAction(actionId)
      if (!action) return { ok: false, error: t('The action no longer exists.') }
      return actionSecrets.stage(action, values, save)
    }
  )
  on(IPC.actionsReleaseSecrets, [Id], (token) => actionSecrets.release(token))
  handle(IPC.actionsForgetSecret, [Id, ParamName], async (actionId, name): Promise<Result> => {
    try {
      await actionSecrets.forget(actionId, name)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  handle(
    IPC.actionsSaveSecret,
    [Id, ParamName, z.string().min(1).max(MAX_PARAM_VALUE)],
    async (actionId, name, value): Promise<Result> => {
      const action = findAction(actionId)
      if (!action) return { ok: false, error: t('The action no longer exists.') }
      return actionSecrets.save(action, name, value)
    }
  )
  handle(IPC.actionsPickFiles, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select files to attach'),
      properties: ['openFile', 'multiSelections', 'showHiddenFiles']
    })
    return res.canceled ? null : res.filePaths
  })

  /* ---------------- Terminal editor ---------------- */

  const terminalEditor = new TerminalEditor({
    ssh,
    editor: () => deps.settings.current.terminalEditor,
    sudoPassword: (connId) => sudoPasswords.get(connId),
    onExit: (paneId, code, signal) => send(IPC.editorExit, paneId, code, signal)
  })
  handle(
    IPC.editorOpen,
    [Id, Id, z.string().min(1).max(EDITOR_PATH_MAX), z.boolean(), Dim, Dim],
    (connId, paneId, path, sudo, cols, rows): Promise<Result> => {
      void logger.stop(paneId)
      return terminalEditor.open({ connId, paneId, path, sudo, cols, rows })
    }
  )

  /* ---------------- Auslastung (Statusleiste) ---------------- */

  const MONITOR_INTERVAL_MS = 3000
  let monitor: {
    connId: string
    local: boolean
    timer: NodeJS.Timeout
    counters: MonitorCounters | null
    busy: boolean
    fails: number
  } | null = null
  const runLocal = (cmd: string): Promise<string> =>
    new Promise((resolve, reject) => {
      execChild(cmd, { shell: '/bin/sh', timeout: 8000, maxBuffer: 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
    })
  const stopMonitor = (): void => {
    if (monitor) clearInterval(monitor.timer)
    monitor = null
  }
  const pollMonitor = async (): Promise<void> => {
    const m = monitor
    if (!m || m.busy) return
    m.busy = true
    try {
      const out = m.local ? await runLocal(MONITOR_COMMAND) : await ssh.exec(m.connId, MONITOR_COMMAND)
      if (monitor !== m) return
      const { stats, counters } = parseStats(out, m.counters, Date.now())
      m.counters = counters
      m.fails = 0
      send(IPC.monitorStats, { connId: m.connId, stats })
    } catch (err) {
      if (monitor !== m) return
      m.fails++
      send(IPC.monitorStats, { connId: m.connId, error: errorText(err) })
      // Bei dauerhaftem Fehler (z. B. kein Linux) seltener nachfragen
      if (m.fails >= 3) {
        clearInterval(m.timer)
        m.timer = setInterval(() => void pollMonitor(), MONITOR_INTERVAL_MS * 10)
      }
    } finally {
      m.busy = false
    }
  }
  on(IPC.monitorStart, [Id, z.boolean()], (connId, isLocal) => {
    if (monitor?.connId === connId) return
    stopMonitor()
    if (isLocal && process.platform === 'win32') {
      send(IPC.monitorStats, { connId, error: t('Not available on Windows') })
      return
    }
    monitor = { connId, local: isLocal, timer: setInterval(() => void pollMonitor(), MONITOR_INTERVAL_MS), counters: null, busy: false, fails: 0 }
    void pollMonitor()
    // Zweite Messung früher, damit CPU und Netzwerk (Differenzwerte) schnell erscheinen
    const started = monitor
    setTimeout(() => {
      if (monitor === started) void pollMonitor()
    }, 1000)
  })
  on(IPC.monitorStop, [Id], (connId) => {
    if (monitor?.connId === connId) stopMonitor()
  })

  /* ---------------- SFTP ---------------- */

  /* sudo für den Dateibrowser: Passwort nur im Speicher, solange die Verbindung besteht */
  const sudoPasswords = new Map<string, string>()
  const sudoFs = new SudoFs((connId, cmd) => ssh.execStream(connId, cmd))

  const confirmOverwrite = async (message: string, detail: string): Promise<boolean> => {
    if (win.isDestroyed()) return false
    const res = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [t('Overwrite'), t('Cancel')],
      defaultId: 1,
      cancelId: 1,
      message,
      detail
    })
    return res.response === 0
  }

  const sftp = new SftpService({
    getSftp: (connId) => ssh.getSftp(connId),
    sudoPassword: (connId) => sudoPasswords.get(connId),
    sudoFs,
    onTransfer: (e) => send(IPC.sftpTransfer, e),
    onTransferEnd: (e, path) => {
      const target = activity.targetOf(e.connId)
      if (!target || (e.status !== 'done' && e.status !== 'error' && e.status !== 'cancelled')) return
      const { connId: connection, direction, status: result, filesDone: files, bytes, message } = e
      activity.report({ kind: 'transfer', connection, target, direction, path, result, files, bytes, ...(message ? { error: message } : {}) })
    },
    trash: (path) => shell.trashItem(path),
    confirm: confirmOverwrite
  })

  const localEdits = new LocalEdits({
    fetch: (connId, remote, path) => sftp.fetchFile(connId, remote, path),
    store: (connId, path, remote) => sftp.storeFile(connId, path, remote),
    state: (connId, remote) => sftp.remoteState(connId, remote),
    confirmOverwrite: (name) =>
      confirmOverwrite(t('“{name}” was changed on the server since it was opened.', { name }), t('Overwriting replaces the version on the server with your version.')),
    editor: () => editorCommand(deps.settings.current.localEditor),
    onEvent: (e) => send(IPC.sftpLocalEdit, e)
  })

  const Path = z.string().min(1).max(4096)
  const Paths = z.array(Path).min(1).max(10_000)
  handle(IPC.sftpHome, [Id], (connId) => sftp.home(connId))
  handle(IPC.sftpList, [Id, Path], (connId, path) => sftp.list(connId, path))
  /** Runs a change of files on the server and reports it if it succeeded */
  const fileOperation = async (connId: string, operation: FileOperation, paths: string[], result: Promise<Result>, details: { newPath?: string; mode?: number } = {}): Promise<Result> => {
    const target = activity.targetOf(connId)
    const res = await result
    if (res.ok && target) activity.report({ kind: 'fileOperation', connection: connId, target, operation, paths, ...details })
    return res
  }
  handle(IPC.sftpMkdir, [Id, Path], (connId, path) => fileOperation(connId, 'createFolder', [path], sftp.mkdir(connId, path)))
  handle(IPC.sftpRename, [Id, Path, Path], (connId, from, to) => fileOperation(connId, 'rename', [from], sftp.rename(connId, from, to), { newPath: to }))
  handle(IPC.sftpRemove, [Id, Paths], (connId, paths) => fileOperation(connId, 'delete', paths, sftp.remove(connId, paths)))
  const Options = z
    .object({ decisions: z.record(z.string().min(1).max(4096), z.enum(CONFLICT_DECISIONS)).optional(), keepTimes: z.boolean().optional() })
    .optional()
  const Direction = z.enum(['upload', 'download'])
  handle(IPC.sftpUpload, [Id, Paths, Path, Options], (connId, local, dir, options) => sftp.upload(connId, local, dir, options))
  handle(IPC.sftpDownload, [Id, Paths, Path, Options], (connId, remote, dir, options) => sftp.download(connId, remote, dir, options))
  handle(IPC.sftpConflicts, [Id, Direction, Paths, Path], (connId, direction, sources, dir) => sftp.conflicts(connId, direction, sources, dir))
  on(IPC.sftpCancel, [Id], (id) => sftp.cancel(id))
  on(IPC.sftpPause, [Id], (id) => sftp.pause(id))
  on(IPC.sftpResume, [Id], (id) => sftp.resume(id))
  on(IPC.sftpForget, [z.array(Id).max(10_000)], (ids) => sftp.forget(ids))
  handle(IPC.sftpChmod, [Id, Paths, z.number().int().min(0).max(0o7777), z.boolean()], (connId, paths, mode, recursive) =>
    fileOperation(connId, 'permissions', paths, sftp.chmod(connId, paths, mode, recursive), { mode })
  )
  handle(IPC.sftpCompare, [Id, Path, Path], (connId, localDir, remoteDir) => sftp.compare(connId, localDir, remoteDir))
  handle(
    IPC.sftpSync,
    [Id, Path, Path, z.array(z.object({ path: Path, action: z.enum(SYNC_ACTIONS) })).min(1).max(100_000)],
    (connId, localDir, remoteDir, items) => {
      const deleted = items.filter((i) => i.action === 'deleteRemote').map((i) => posix.join(remoteDir, i.path))
      const result = sftp.sync(connId, localDir, remoteDir, items)
      return deleted.length ? fileOperation(connId, 'delete', deleted, result) : result
    }
  )
  handle(IPC.sftpEditLocally, [Id, Path], (connId, path) => localEdits.open(connId, path))

  handle(IPC.localFilesHome, [], () => app.getPath('home'))
  handle(IPC.localFilesList, [Path], (path) => listLocal(path))
  handle(IPC.localFilesMkdir, [Path, z.string().max(255)], (dir, name) => makeLocalDir(dir, name))
  handle(IPC.localFilesRename, [Path, z.string().max(255)], (path, name) => renameLocal(path, name))
  handle(IPC.localFilesTrash, [Paths], (paths) => trashLocal(paths, (path) => shell.trashItem(path)))
  handle(IPC.localFilesPickProgram, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Select program'),
      ...(process.platform === 'win32' ? { filters: [{ name: t('Programs'), extensions: ['exe'] }] } : {}),
      ...(process.platform === 'darwin' ? { defaultPath: '/Applications' } : process.platform === 'linux' ? { defaultPath: '/usr/bin' } : {}),
      properties: ['openFile']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  handle(IPC.sftpSudoState, [Id], async (connId) => {
    const sessionId = ssh.sessionIdOf(connId)
    const canSave = !!sessionId && deps.secrets.info().available
    const saved = sessionId ? await deps.secrets.isSaved(sessionId, 'sudo') : false
    return { active: sudoPasswords.has(connId), saved, canSave }
  })
  handle(IPC.sftpSudoEnable, [Id, z.string().max(10_000).optional(), z.boolean().optional()], async (connId, password, save): Promise<Result> => {
    const sessionId = ssh.sessionIdOf(connId)
    const pw = password ?? (sessionId ? await deps.secrets.get(sessionId, 'sudo') : undefined)
    if (pw === undefined) return { ok: false, error: t('No sudo password is saved.') }
    try {
      await sudoFs.validate(connId, pw)
    } catch (err) {
      // Forget the saved password only when sudo rejected it, not after other failures (e.g. a lost connection)
      if (password === undefined && sessionId && err instanceof SudoError && err.passwordRejected) {
        await deps.secrets.remove(sessionId, 'sudo').catch(() => undefined)
      }
      return { ok: false, error: errorText(err) }
    }
    sudoPasswords.set(connId, pw)
    const target = activity.targetOf(connId)
    if (target) activity.report({ kind: 'sudoMode', connection: connId, target })
    if (save && password !== undefined && sessionId && deps.secrets.info().available) {
      await deps.secrets.set(sessionId, 'sudo', pw).catch(() => undefined)
    }
    return { ok: true, value: undefined }
  })
  handle(IPC.sftpSudoDisable, [Id], (connId) => {
    sudoPasswords.delete(connId)
  })

  /* ---------------- Send the saved password to a password prompt in the terminal ---------------- */

  /**
   * Password for prompts in the terminal of a connection: the (verified) password of the file browser's sudo mode,
   * else the saved sudo password, else the saved login password. Never for "Connect as …"
   * (other user than the saved one). `null`: saved, but the master password was not entered.
   */
  async function terminalPassword(connId: string): Promise<string | undefined | null> {
    const active = sudoPasswords.get(connId)
    if (active !== undefined) return active
    const sessionId = ssh.sessionIdOf(connId)
    if (!sessionId) return undefined
    for (const kind of ['sudo', 'password'] as const) {
      if (await deps.secrets.isSaved(sessionId, kind)) return (await deps.secrets.get(sessionId, kind)) ?? null
    }
    // Password of the credential profile the session signs in with
    const session = findSession(sessionId)
    const profile = session && !isUntrustedShared(sessionId, deps.settings.current.sharedSources) ? resolveLogin(deps.settings.current, session.config).profile : null
    if (profile && (await deps.secrets.isSaved(credentialSecretId(profile.id), 'password'))) {
      return (await deps.secrets.get(credentialSecretId(profile.id), 'password')) ?? null
    }
    return undefined
  }

  handle(IPC.sshSendPassword, [Id], async (paneId): Promise<Result> => {
    const connId = ssh.connIdOfPane(paneId)
    const tracker = passwordPrompts.get(paneId)
    if (!connId || !tracker) return { ok: false, error: t('Not connected.') }
    if (tracker.rejected) return { ok: false, error: t('The saved password was not accepted. Enter the password in the terminal.') }
    if (!tracker.active) return { ok: false, error: t('The terminal does not show a password prompt.') }
    const password = await terminalPassword(connId)
    if (password === null) return { ok: false, error: t('The password was not sent because the master password was not entered.') }
    if (password === undefined) return { ok: false, error: t('No password is saved for this session.') }
    // The prompt may have ended while the master password was requested
    if (passwordPrompts.get(paneId) !== tracker || ssh.connIdOfPane(paneId) !== connId || !tracker.active) {
      return { ok: false, error: t('The terminal does not show a password prompt.') }
    }
    ssh.write(paneId, password + '\r')
    passwordPromptState(paneId, tracker.markSent())
    return { ok: true, value: undefined }
  })

  /* ---------------- Clean-up ---------------- */

  /** Answers every open login and master password prompt with "cancel" */
  const cancelPendingPrompts = (): void => {
    for (const resolve of pendingPrompts.values()) resolve({ ok: false })
    pendingPrompts.clear()
    for (const resolve of pendingVaultPrompts.values()) resolve({ action: 'cancel' })
    pendingVaultPrompts.clear()
  }

  win.webContents.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
    // Neu laden (z. B. Strg+R im Dev-Modus) → alte Verbindungen trennen.
    if (!isMainFrame || isInPlace) return
    cancelPendingPrompts()
    void logger.stopAll()
    ssh.disconnectAll()
    local.closeAll()
    streams.closeAll()
    for (const id of [...rdpPendingSave.keys()]) rdpProxy.close(id)
    vncProxy.closeAll()
    activity.allDisconnected()
  })
  win.on('closed', () => {
    void logger.stopAll()
    rdpProxy.stop()
    vncProxy.stop()
    void rdpSaver.endAll()
    stopMonitor()
    local.closeAll()
    streams.closeAll()
    cancelPendingPrompts()
    void localEdits.close()
    ssh.disconnectAll()
    activity.allDisconnected()
  })
}
