import { app, clipboard, dialog, ipcMain, nativeTheme, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import pkg from '../../package.json'
import { MONITOR_COMMAND, parseStats, type MonitorCounters } from '@shared/monitor'
import { IPC } from '@shared/api'
import { allSessions } from '@shared/tree'
import {
  agentKeySecretId,
  ConnectOverrideSchema,
  defaultKeySecretId,
  SessionsFileSchema,
  SettingsSchema,
  type KeyInfo,
  type Result,
  type PromptRequest,
  type PromptResponse,
  type SessionsFile,
  type Settings
} from '@shared/types'
import type { JsonFile } from './store/JsonFile'
import type { Secrets } from './store/Secrets'
import type { KnownHosts } from './ssh/KnownHosts'
import { agentStatus, checkPassphrase, defaultKeyPaths, findLocalKeys, inspectKey } from './ssh/agent'
import { SshManager } from './ssh/SshManager'
import { SftpService } from './sftp/SftpService'
import { SudoFs } from './sftp/SudoFs'
import { findRdpClient, installHint, RdpManager } from './rdp/RdpManager'
import { LocalTerminals } from './local/LocalTerminals'
import { exec as execChild } from 'node:child_process'
import { titleBarOverlay } from './windowStyle'

interface Deps {
  win: BrowserWindow
  sessionsFile: JsonFile<SessionsFile>
  sessions: { current: SessionsFile }
  settingsFile: JsonFile<Settings>
  settings: { current: Settings }
  secrets: Secrets
  knownHosts: KnownHosts
}

const Str = z.string().max(100_000)
const Id = z.string().min(1).max(200)
const Dim = z.number().int().min(1).max(10_000)
const PromptResponseSchema: z.ZodType<PromptResponse> = z.union([
  z.object({ ok: z.literal(false) }),
  z.object({
    ok: z.literal(true),
    value: z.string().optional(),
    values: z.array(z.string()).optional(),
    save: z.boolean().optional()
  })
])

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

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
      if (!fromOurWindow(e)) throw new Error('Unbekannter Absender')
      const args = schemas.map((s, i) => s.parse(raw[i])) as { [K in keyof A]: z.infer<A[K]> }
      return fn(...args)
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
      if (parsed.some((r) => !r.success)) return
      fn(...(parsed.map((r) => r.data) as { [K in keyof A]: z.infer<A[K]> }))
    })
  }

  /* ---------------- App / Fenster / Zwischenablage ---------------- */

  // Version aus package.json (app.getVersion() liefert im Entwicklungsmodus die Electron-Version)
  handle(IPC.appVersion, [], () => pkg.version)
  handle(IPC.openExternal, [Str], async (url) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  })
  on(IPC.winClose, [], () => win.close())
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

  /* ---------------- Sessions / Einstellungen ---------------- */

  handle(IPC.sessionsLoad, [], () => deps.sessions.current)
  handle(IPC.sessionsSave, [z.unknown()], async (raw) => {
    const parsed = SessionsFileSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'Ungültige Session-Daten' }
    deps.sessions.current = parsed.data
    try {
      await deps.sessionsFile.save(parsed.data)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: `Speichern fehlgeschlagen: ${errorText(err)}` }
    }
  })

  handle(IPC.settingsLoad, [], () => deps.settings.current)
  handle(IPC.settingsSave, [z.unknown()], async (raw) => {
    try {
      const parsed = SettingsSchema.parse(raw)
      deps.settings.current = parsed
      await deps.settingsFile.save(parsed)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorText(err) }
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
  // Verwaiste Einträge (gelöschte Sessions/Schlüssel) beim Start aufräumen.
  void deps.secrets
    .prune(
      new Set([
        ...allSessions(deps.sessions.current.tree).map((s) => s.id),
        ...deps.settings.current.agentKeys.map((k) => agentKeySecretId(k.id)),
        ...defaultKeyPaths().map(defaultKeySecretId)
      ])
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
      if (!(await checkPassphrase(path, passphrase))) return { ok: false, error: 'Passphrase falsch.' }
      if (!deps.secrets.info().available) return { ok: true, value: undefined }
      await deps.secrets.set(agentKeySecretId(keyId), 'passphrase', passphrase)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }
  })
  handle(IPC.agentFindLocalKeys, [], () => findLocalKeys())

  /* ---------------- Dialoge ---------------- */

  handle(IPC.pickKeyFile, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Privaten SSH-Schlüssel auswählen',
      defaultPath: `${app.getPath('home')}/.ssh`,
      properties: ['openFile', 'showHiddenFiles']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  handle(IPC.pickDirectory, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Zielordner wählen',
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })
  handle(IPC.pickFiles, [], async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Dateien hochladen',
      properties: ['openFile', 'multiSelections']
    })
    return res.canceled ? null : res.filePaths
  })

  /* ---------------- SSH ---------------- */

  const pendingPrompts = new Map<string, (r: PromptResponse) => void>()

  /** Rückfrage an die Oberfläche (Host-Schlüssel, Passwort …); `signal` bricht sie ab. */
  const promptUser = (connId: string, request: PromptRequest, signal: AbortSignal): Promise<PromptResponse> =>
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

  const ssh = new SshManager({
    getSession: async (id) => allSessions(deps.sessions.current.tree).find((s) => s.id === id),
    getSettings: () => deps.settings.current,
    secrets: deps.secrets,
    knownHosts: deps.knownHosts,
    events: {
      status: (e) => {
        if (e.status !== 'ready') sudoPasswords.delete(e.connId)
        send(IPC.sshStatus, e)
      },
      stage: (e) => send(IPC.sshStage, e),
      data: (paneId, data) => send(IPC.sshData, paneId, data),
      shellClosed: (paneId) => send(IPC.sshShellClosed, paneId),
      prompt: (connId, request, signal) => promptUser(connId, request, signal)
    }
  })

  /* ---------------- RDP (FreeRDP in eigenem Fenster) ---------------- */

  const rdp = new RdpManager({
    getSession: async (id) => allSessions(deps.sessions.current.tree).find((s) => s.id === id),
    getDefaultUsername: () => deps.settings.current.defaultUsername,
    secrets: deps.secrets,
    status: (e) => send(IPC.sshStatus, e),
    log: (termId, text) => send(IPC.rdpLog, termId, text),
    prompt: (connId, request, signal) => promptUser(connId, request, signal)
  })
  handle(IPC.rdpStart, [Id, Id, Id, z.boolean().optional()], (connId, sessionId, termId, retry) => rdp.start(connId, sessionId, termId, retry))
  on(IPC.rdpStop, [Id], (connId) => rdp.stop(connId))
  handle(IPC.rdpCheck, [], () => {
    const c = findRdpClient()
    return { found: !!c, client: c?.path, hint: installHint() }
  })

  handle(IPC.sshConnect, [Id, Id, ConnectOverrideSchema.optional()], (connId, sessionId, override) =>
    ssh.connect(connId, sessionId, override)
  )
  handle(IPC.sshDisconnect, [Id], (connId) => {
    sudoPasswords.delete(connId)
    if (monitor?.connId === connId) stopMonitor()
    sftp.cancelAllFor(connId)
    ssh.disconnect(connId)
  })
  handle(IPC.sshOpenShell, [Id, Id, Dim, Dim, z.boolean()], (connId, paneId, cols, rows, runStartup) =>
    ssh.openShell(connId, paneId, cols, rows, runStartup)
  )
  /* Lokale Terminals: gleiche Kanäle für Daten/Eingabe, Weiterleitung je Bereich */
  const local = new LocalTerminals({
    data: (paneId, data) => send(IPC.sshData, paneId, data),
    exit: (paneId) => send(IPC.sshShellClosed, paneId)
  })
  handle(IPC.localSpawn, [Id, Dim, Dim], (paneId, cols, rows) => local.spawn(paneId, cols, rows))

  on(IPC.sshCloseShell, [Id], (paneId) => (local.has(paneId) ? local.close(paneId) : ssh.closeShell(paneId)))
  on(IPC.sshWrite, [Id, z.string()], (paneId, data) => (local.has(paneId) ? local.write(paneId, data) : ssh.write(paneId, data)))
  on(IPC.sshResize, [Id, Dim, Dim], (paneId, cols, rows) =>
    local.has(paneId) ? local.resize(paneId, cols, rows) : ssh.resize(paneId, cols, rows)
  )
  on(IPC.sshPromptReply, [Id, PromptResponseSchema], (requestId, response) => {
    const resolve = pendingPrompts.get(requestId)
    if (!resolve) return
    pendingPrompts.delete(requestId)
    resolve(response)
  })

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
      send(IPC.monitorStats, { connId, error: 'Unter Windows nicht verfügbar' })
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

  const sftp = new SftpService({
    getSftp: (connId) => ssh.getSftp(connId),
    sudoPassword: (connId) => sudoPasswords.get(connId),
    sudoFs,
    onTransfer: (e) => send(IPC.sftpTransfer, e),
    confirm: async (message, detail) => {
      if (win.isDestroyed()) return false
      const res = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['Überschreiben', 'Abbrechen'],
        defaultId: 1,
        cancelId: 1,
        message,
        detail
      })
      return res.response === 0
    }
  })

  const Path = z.string().min(1).max(4096)
  handle(IPC.sftpHome, [Id], (connId) => sftp.home(connId))
  handle(IPC.sftpList, [Id, Path], (connId, path) => sftp.list(connId, path))
  handle(IPC.sftpMkdir, [Id, Path], (connId, path) => sftp.mkdir(connId, path))
  handle(IPC.sftpRename, [Id, Path, Path], (connId, from, to) => sftp.rename(connId, from, to))
  handle(IPC.sftpRemove, [Id, z.array(Path).min(1)], (connId, paths) => sftp.remove(connId, paths))
  handle(IPC.sftpUpload, [Id, z.array(Path).min(1), Path], (connId, local, dir) => sftp.upload(connId, local, dir))
  handle(IPC.sftpDownload, [Id, z.array(Path).min(1), Path], (connId, remote, dir) =>
    sftp.download(connId, remote, dir)
  )
  on(IPC.sftpCancel, [Id], (id) => sftp.cancel(id))

  handle(IPC.sftpSudoState, [Id], async (connId) => {
    const sessionId = ssh.sessionIdOf(connId)
    const canSave = !!sessionId && deps.secrets.info().available
    const saved = sessionId ? !!(await deps.secrets.get(sessionId, 'sudo')) : false
    return { active: sudoPasswords.has(connId), saved, canSave }
  })
  handle(IPC.sftpSudoEnable, [Id, z.string().max(10_000).optional(), z.boolean().optional()], async (connId, password, save): Promise<Result> => {
    const sessionId = ssh.sessionIdOf(connId)
    const pw = password ?? (sessionId ? await deps.secrets.get(sessionId, 'sudo') : undefined)
    if (pw === undefined) return { ok: false, error: 'Kein gespeichertes sudo-Passwort.' }
    try {
      await sudoFs.validate(connId, pw)
    } catch (err) {
      // Gespeichertes Passwort stimmt nicht mehr → vergessen
      if (password === undefined && sessionId) await deps.secrets.remove(sessionId, 'sudo').catch(() => undefined)
      return { ok: false, error: errorText(err) }
    }
    sudoPasswords.set(connId, pw)
    if (save && password !== undefined && sessionId && deps.secrets.info().available) {
      await deps.secrets.set(sessionId, 'sudo', pw).catch(() => undefined)
    }
    return { ok: true, value: undefined }
  })
  handle(IPC.sftpSudoDisable, [Id], (connId) => {
    sudoPasswords.delete(connId)
  })

  /* ---------------- Aufräumen ---------------- */

  win.webContents.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
    // Neu laden (z. B. Strg+R im Dev-Modus) → alte Verbindungen trennen.
    if (!isMainFrame || isInPlace) return
    for (const resolve of pendingPrompts.values()) resolve({ ok: false })
    pendingPrompts.clear()
    ssh.disconnectAll()
    local.closeAll()
    rdp.stopAll()
  })
  win.on('closed', () => {
    rdp.stopAll()
    stopMonitor()
    local.closeAll()
    for (const resolve of pendingPrompts.values()) resolve({ ok: false })
    pendingPrompts.clear()
    ssh.disconnectAll()
  })
}
