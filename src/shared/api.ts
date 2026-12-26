import type { AppFunction } from './appFunctions'
import type { PolicyState } from './policy'
import type { ActionsFile } from './actions'
import type { LogFields, LogLevel } from './appLog'
import type { CompareResult, LocalEditEvent, LocalListing, SyncItem, TransferConflict, TransferOptions } from './files'
import type { HostStats } from './monitor'
import type { SerialOptions, SerialPort } from './serial'
import type { LocalShell } from './shells'
import type { UpdateInfo } from './update'
import type { SharedOp, SharedSourceView } from './sharedSessions'
import type { WorkspaceFile } from './workspace'
import type {
  AgentStatus,
  RdpPrepared,
  ConnectOverride,
  ConnStageEvent,
  ConnStatusEvent,
  KeyGenerateRequest,
  KeyInfo,
  NewKeyDefaults,
  PublicKeyInfo,
  MasterPasswordPromptEvent,
  MasterPasswordResponse,
  PromptEvent,
  VaultState,
  PromptResponse,
  RemoteEntry,
  Result,
  SessionsFile,
  TreeNode,
  Settings,
  TransferDirection,
  TransferEvent
} from './types'

export type Unsubscribe = () => void

/** A Windows action prepared for copying to a remote desktop */
export interface DesktopFiles {
  /** Name of the folder that holds the files */
  folder: string
  files: { name: string; data: Uint8Array }[]
}

export interface SessionImportData {
  /** Names of the files read, without folders */
  fileNames: string[]
  tree: TreeNode[]
  /** Entries that were recognized but cannot be imported, e.g. Telnet connections */
  unsupported: number
}

/** What a terminal without SSH is connected to */
export type StreamSource =
  | { kind: 'session'; sessionId: string }
  /** A detected serial port, opened without a session */
  | { kind: 'serial'; path: string; options: SerialOptions }

export interface StreamOpened {
  /** Serial connections: the port in use and its settings */
  serial?: { path: string; options: SerialOptions }
}

type ClipboardKind = 'clipboard' | 'selection'

export interface MonitorEvent {
  connId: string
  stats?: HostStats
  error?: string
}

interface SecretsInfo {
  /** Passwords can be saved (protected by the master password) */
  available: boolean
  backend: string
}

export interface VaultStatus {
  state: VaultState
  /** Sessions with passwords saved by an older version, waiting for a master password */
  legacy: number
  /** The master-password-protected key is additionally encrypted with the keyring of the operating system */
  keyring: boolean
  backend: string
}

export interface LinTermApi {
  platform: string
  /** Nur in automatischen Tests gesetzt */
  testMode: boolean
  /** Functions that do not exist here, so the windows leave them out. The desktop app has all of them. */
  missing: readonly AppFunction[]

  app: {
    version(): Promise<string>
    openExternal(url: string): Promise<void>
    /** Asks GitHub for the latest release (only on request or with the setting turned on) */
    checkUpdate(): Promise<Result<UpdateInfo>>
    /** The system resumed from sleep or the screen was unlocked */
    onResumed(cb: () => void): Unsubscribe
  }

  window: {
    close(): void
    setTheme(theme: 'system' | 'light' | 'dark'): void
    /** Puts the app window into full screen or back; resolves with the state afterwards */
    setFullScreen(on: boolean): Promise<boolean>
    /** Whether the app window is in full screen */
    isFullScreen(): Promise<boolean>
    /** The window entered or left full screen (also through the system, e.g. the macOS window button) */
    onFullScreenChange(cb: (on: boolean) => void): Unsubscribe
  }

  clipboard: {
    /** 'selection' = primäre Auswahl unter Linux (zuletzt markierter Text); sonst wie 'clipboard' */
    readText(kind?: ClipboardKind): Promise<string>
    writeText(text: string, kind?: ClipboardKind): Promise<void>
    /**
     * Text and HTML on the clipboard, read in the main process. Unlike the browser clipboard API it
     * works without the window focus and while another program changes the clipboard.
     */
    readRich(): Promise<{ text: string; html: string }>
  }

  sessions: {
    load(): Promise<SessionsFile>
    save(data: SessionsFile): Promise<Result>
    /** Exports the whole tree (null) or one folder to a file selected by the user; null if cancelled */
    exportToFile(folderId: string | null): Promise<Result<{ path: string }> | null>
    /**
     * Reads files selected by the user (LinTerm exports or session files of other programs); null if cancelled.
     * The nodes still need prepareImport.
     */
    importFromFile(): Promise<Result<SessionImportData> | null>
    /** Reads the OpenSSH client configuration of the user (~/.ssh/config) */
    importSshConfig(): Promise<Result<SessionImportData>>
  }

  shared: {
    /** Current state of the shared session files */
    list(): Promise<SharedSourceView[]>
    /** Applies one change to a shared session file (IDs without prefix) */
    apply(sourceId: string, op: SharedOp): Promise<{ ok: true } | { ok: false; error: string; conflict?: boolean }>
    /** Checks the files for changes now */
    refresh(): Promise<void>
    /** Lets the user select an existing shared session file; null if cancelled */
    pickFile(): Promise<string | null>
    /** Lets the user create a new, empty shared session file; null if cancelled */
    createFile(): Promise<Result<string> | null>
    onChanged(cb: (views: SharedSourceView[]) => void): Unsubscribe
  }

  settings: {
    /** Settings in effect: those of the user with the values an administrator set */
    load(): Promise<Settings>
    save(data: Settings): Promise<Result>
  }

  /** Restrictions set by an administrator */
  policy: {
    state(): Promise<PolicyState>
    onChanged(cb: (state: PolicyState) => void): Unsubscribe
  }

  /** Open tabs and recently used sessions */
  workspace: {
    load(): Promise<WorkspaceFile>
    save(data: WorkspaceFile): Promise<Result>
  }

  secrets: {
    info(): Promise<SecretsInfo>
    has(sessionId: string): Promise<{ password: boolean; passphrase: boolean }>
    set(sessionId: string, kind: 'password' | 'passphrase', value: string): Promise<Result>
    remove(sessionId: string, kind?: 'password' | 'passphrase'): Promise<Result>
    /** Deletes the saved passwords of all sessions of a shared file (prefix from sharedIdPrefix) */
    removeByPrefix(prefix: string): Promise<Result>
  }

  vault: {
    status(): Promise<VaultStatus>
    /** Sets the first master password (and migrates passwords saved by an older version) */
    setup(master: string): Promise<Result>
    change(oldMaster: string, newMaster: string): Promise<Result>
    /** Asks for the master password once after the app started, if enabled and needed; resolves when that is done */
    unlockAtStart(): Promise<void>
    lock(): Promise<void>
    /** Deletes all saved passwords and the master password */
    reset(): Promise<Result>
    respondPrompt(requestId: string, response: MasterPasswordResponse): void
    onPrompt(cb: (e: MasterPasswordPromptEvent) => void): Unsubscribe
    onChanged(cb: (state: VaultState) => void): Unsubscribe
  }

  agent: {
    status(): Promise<AgentStatus>
    /** Schlüsseldatei prüfen (Typ, Fingerprint, verschlüsselt?) */
    inspectKey(path: string): Promise<Result<KeyInfo>>
    /** Passphrase prüfen und im Schlüsselbund speichern */
    savePassphrase(keyId: string, path: string, passphrase: string): Promise<Result>
    /** Private Schlüssel in ~/.ssh finden */
    findLocalKeys(): Promise<string[]>
    newKeyDefaults(): Promise<NewKeyDefaults>
    /** Generates a key pair and saves it; returns the full path of the private key */
    generateKey(req: KeyGenerateRequest): Promise<Result<string>>
    /** Public key of a private key file; null: the passphrase is needed (or was incorrect) */
    publicKey(path: string, passphrase?: string): Promise<Result<PublicKeyInfo | null>>
  }

  dialog: {
    pickKeyFile(): Promise<string | null>
    /** Where to save a new key */
    pickNewKeyFile(path: string): Promise<string | null>
    pickDirectory(): Promise<string | null>
    pickFiles(): Promise<string[] | null>
  }

  files: {
    /** Lokaler Pfad einer per Drag & Drop abgelegten Datei. */
    pathForFile(file: File): string
  }

  ssh: {
    connect(connId: string, sessionId: string, override?: ConnectOverride): Promise<Result>
    disconnect(connId: string): Promise<void>
    openShell(connId: string, paneId: string, cols: number, rows: number, runStartup: boolean): Promise<Result>
    closeShell(paneId: string): void
    write(paneId: string, data: string): void
    resize(paneId: string, cols: number, rows: number): void
    respondPrompt(requestId: string, response: PromptResponse): void
    onData(cb: (paneId: string, data: string) => void): Unsubscribe
    onShellClosed(cb: (paneId: string, message?: string) => void): Unsubscribe
    onStatus(cb: (e: ConnStatusEvent) => void): Unsubscribe
    onStage(cb: (e: ConnStageEvent) => void): Unsubscribe
    onPrompt(cb: (e: PromptEvent) => void): Unsubscribe
    onPromptCancel(cb: (requestId: string) => void): Unsubscribe
    /**
     * Answer the password prompt shown in SSH terminal pane `paneId` with the password saved for the
     * session (sudo mode, saved sudo password or saved login password). The password stays in the main process.
     */
    sendPassword(paneId: string): Promise<Result>
    /** Whether an SSH terminal pane shows a password prompt that can be answered with sendPassword */
    onPasswordPrompt(cb: (paneId: string, active: boolean) => void): Unsubscribe
  }

  rdp: {
    /** Zugangsdaten ermitteln (ggf. nachfragen) und ein Proxy-Ticket ausstellen; `retry` = gespeichertes Passwort nicht verwenden */
    prepare(connId: string, sessionId: string, retry?: boolean): Promise<Result<RdpPrepared>>
    /** Anmeldung erfolgreich → gewünschtes Speichern des Passworts ausführen */
    connected(connId: string): void
    /** Anmeldung fehlgeschlagen → falsch gespeichertes Passwort vergessen */
    authFailed(connId: string): void
    /** Verbindung beenden (Tickets/Tunnel schließen) */
    close(connId: string): void
    /** Genaue Fehlermeldung des Proxys */
    onError(cb: (connId: string, message: string) => void): Unsubscribe
    /**
     * Saving files copied on the remote computer: asks for the target folder and returns the id
     * of the save, or null if the user cancelled. Names are sanitized in the main process; files
     * are never overwritten.
     */
    saveBegin(): Promise<{ id: string; folder: string } | null>
    /** Creates a folder or file (path parts inside the copied collection); returns the file id, null for a folder */
    saveCreate(saveId: string, parts: string[], directory: boolean): Promise<string | null>
    /** Appends a chunk (at most RDP_SAVE_CHUNK_MAX bytes) to a file */
    saveWrite(fileId: string, data: Uint8Array): Promise<void>
    /** Finishes a file; `ok` false removes it */
    saveClose(fileId: string, ok: boolean): Promise<void>
    /** Ends a save; incomplete files are removed */
    saveEnd(saveId: string): Promise<void>
    /** Shows the folder in the file manager */
    openFolder(saveId: string): Promise<void>
  }

  actions: {
    load(): Promise<ActionsFile>
    save(data: ActionsFile): Promise<Result>
    /** Aktion prüfen (Dateien vorhanden, Namen gültig); liefert Anzahl und Größe der Dateien */
    check(actionId: string): Promise<Result<{ files: number; bytes: number }>>
    /**
     * Run the action on an existing SSH connection in the terminal pane `paneId`.
     * `secretsToken` comes from `prepareSecrets`; without it, secret parameters use their saved values.
     */
    run(connId: string, paneId: string, actionId: string, params: Record<string, string>, secretsToken: string | null, cols: number, rows: number): Promise<Result>
    /**
     * Run a Windows action over PowerShell Remoting on the host of the RDP session `sessionId`, with the
     * output in the terminal pane `paneId`. Only possible on Windows; `connId` is used for sign-in prompts.
     */
    runRemoting(connId: string, sessionId: string, paneId: string, actionId: string, params: Record<string, string>, secretsToken: string | null): Promise<Result>
    /**
     * Files for copying a Windows action to a remote desktop: the attached files plus a starter (run.cmd)
     * that sets the variables and runs the script. Not possible for actions with secret parameters.
     */
    desktopFiles(actionId: string, sessionId: string, params: Record<string, string>): Promise<Result<DesktopFiles>>
    /** Names of the secret parameters of the action that have a saved value (never the values) */
    savedSecrets(actionId: string): Promise<string[]>
    /**
     * Hands entered values of secret parameters to the main process (empty = use the saved value)
     * and saves those named in `save`. Returns a token for `run`, or null if no value was entered.
     */
    prepareSecrets(actionId: string, values: Record<string, string>, save: string[]): Promise<Result<string | null>>
    /** Discards the values behind a token (last tab that uses it was closed) */
    releaseSecrets(token: string): void
    /** Removes the saved value of a secret parameter */
    forgetSecret(actionId: string, name: string): Promise<Result>
    /** Saves the value of a secret parameter in the encrypted vault (the action must be saved first) */
    saveSecret(actionId: string, name: string, value: string): Promise<Result>
    /** Lokale Dateien zum Mitschicken auswählen */
    pickFiles(): Promise<string[] | null>
    /** Aktion beendet (Exit-Code; null = durch Signal beendet) */
    onExit(cb: (paneId: string, code: number | null, signal?: string) => void): Unsubscribe
  }

  editor: {
    /**
     * Open a remote file in the terminal editor from the settings, in terminal pane `paneId`
     * (new channel on the existing SSH connection). `sudo`: as root, with the password of the sudo mode.
     */
    open(connId: string, paneId: string, path: string, sudo: boolean, cols: number, rows: number): Promise<Result>
    /** Editor closed (exit code; null = ended by a signal) */
    onExit(cb: (paneId: string, code: number | null, signal?: string) => void): Unsubscribe
  }

  sessionLog: {
    /** Folder used for session logs when no folder is set */
    defaultDir(): Promise<string>
    /** Select the folder for session logs; null when cancelled */
    pickDir(): Promise<string | null>
    /** Open the current log folder in the file manager (created if needed) */
    openDir(): Promise<Result>
    /** A session log could not be written */
    onError(cb: (paneId: string, message: string) => void): Unsubscribe
  }
  appLog: {
    /** Writes an entry to the application log (fixed message, variable values in `data`; never secrets) */
    write(level: LogLevel, scope: string, msg: string, data?: LogFields): void
    /** Folder of the application log */
    dir(): Promise<string>
    /** Opens the folder of the application log in the file manager */
    openDir(): Promise<Result>
    /** Exports the logs with private data replaced to a file selected by the user; null if cancelled */
    exportRedacted(): Promise<Result<{ path: string }> | null>
    /** Shows the last exported file in the file manager */
    showExported(): Promise<void>
  }
  vnc: {
    /** Connects and signs in to the VNC server of a session; the viewer then connects to `url` (valid once) */
    connect(connId: string, sessionId: string): Promise<Result<{ url: string }>>
    close(connId: string): void
  }

  stream: {
    /**
     * Opens the connection of a terminal without SSH: a serial port, a Telnet connection or a command on this
     * computer. Input and output use ssh.write/onData, the end is reported with ssh.onShellClosed.
     */
    open(connId: string, paneId: string, source: StreamSource, cols: number, rows: number): Promise<Result<StreamOpened>>
  }

  serial: {
    /** Serial ports of this computer */
    list(): Promise<SerialPort[]>
    /** Changes the settings of an open port */
    update(paneId: string, options: SerialOptions): Promise<Result>
    /** Turns the control lines on or off */
    setLines(paneId: string, dtr: boolean, rts: boolean): Promise<Result>
    sendBreak(paneId: string): Promise<Result>
  }

  local: {
    /** Startet eine lokale Shell in diesem Bereich (Ein-/Ausgabe wie bei SSH über ssh.write/onData) */
    spawn(paneId: string, cols: number, rows: number, shellId?: string): Promise<Result>
    /** Shells installed on this computer that can be selected for the local terminal */
    shells(): Promise<LocalShell[]>
  }

  monitor: {
    /** Auslastung regelmäßig abfragen (nur eine gleichzeitig); `local` = dieser Rechner */
    start(connId: string, local?: boolean): void
    stop(connId: string): void
    onStats(cb: (e: MonitorEvent) => void): Unsubscribe
  }

  /** The files of this computer in file tabs */
  localFiles: {
    home(): Promise<string>
    list(path: string): Promise<Result<LocalListing>>
    mkdir(dir: string, name: string): Promise<Result>
    rename(path: string, name: string): Promise<Result>
    /** Moves the items to the trash */
    trash(paths: string[]): Promise<Result>
    /** Lets the user select a program; null if cancelled */
    pickProgram(): Promise<string | null>
  }

  sftp: {
    home(connId: string): Promise<Result<string>>
    list(connId: string, path: string): Promise<Result<RemoteEntry[]>>
    mkdir(connId: string, path: string): Promise<Result>
    rename(connId: string, from: string, to: string): Promise<Result>
    remove(connId: string, paths: string[]): Promise<Result>
    upload(connId: string, localPaths: string[], remoteDir: string, options?: TransferOptions): Promise<Result>
    download(connId: string, remotePaths: string[], localDir: string, options?: TransferOptions): Promise<Result>
    /** Items that already exist in the target folder */
    conflicts(connId: string, direction: TransferDirection, sources: string[], targetDir: string): Promise<Result<TransferConflict[]>>
    cancelTransfer(id: string): void
    pauseTransfer(id: string): void
    /** Continues a paused or failed transfer, or starts a cancelled one again */
    resumeTransfer(id: string): void
    /** Removes finished, paused or failed transfers from the list; their unfinished files are deleted */
    forgetTransfers(ids: string[]): void
    /** Changes the permissions; `recursive`: also of everything inside the folders */
    chmod(connId: string, paths: string[], mode: number, recursive: boolean): Promise<Result>
    compare(connId: string, localDir: string, remoteDir: string): Promise<Result<CompareResult>>
    /** Carries out the actions the user confirmed after `compare` */
    sync(connId: string, localDir: string, remoteDir: string, items: SyncItem[]): Promise<Result>
    /** Opens a remote file in a program on this computer; changes are uploaded when it is saved */
    editLocally(connId: string, path: string): Promise<Result>
    onLocalEdit(cb: (e: LocalEditEvent) => void): Unsubscribe
    /** sudo-Modus für den Dateibrowser: Zustand */
    sudoState(connId: string): Promise<{ active: boolean; saved: boolean; canSave: boolean }>
    /** sudo einschalten; ohne Passwort wird das gespeicherte verwendet */
    sudoEnable(connId: string, password?: string, save?: boolean): Promise<Result>
    sudoDisable(connId: string): Promise<void>
    onTransfer(cb: (e: TransferEvent) => void): Unsubscribe
  }
}

/** Kanalnamen – an genau einer Stelle definiert. */
export const IPC = {
  appVersion: 'app:version',
  openExternal: 'app:openExternal',
  updateCheck: 'app:updateCheck',
  appResumed: 'app:resumed',
  winClose: 'win:close',
  winSetTheme: 'win:setTheme',
  winSetFullScreen: 'win:setFullScreen',
  winIsFullScreen: 'win:isFullScreen',
  winFullScreenChanged: 'win:fullScreenChanged',
  clipRead: 'clip:read',
  clipWrite: 'clip:write',
  clipReadRich: 'clip:readRich',
  sessionsLoad: 'sessions:load',
  sessionsSave: 'sessions:save',
  sessionsExport: 'sessions:export',
  sessionsImport: 'sessions:import',
  sessionsImportSshConfig: 'sessions:importSshConfig',
  sharedList: 'shared:list',
  sharedApply: 'shared:apply',
  sharedRefresh: 'shared:refresh',
  sharedPickFile: 'shared:pickFile',
  sharedCreateFile: 'shared:createFile',
  sharedChanged: 'shared:changed',
  policyState: 'policy:state',
  policyChanged: 'policy:changed',
  settingsLoad: 'settings:load',
  settingsSave: 'settings:save',
  workspaceLoad: 'workspace:load',
  workspaceSave: 'workspace:save',
  secretsInfo: 'secrets:info',
  secretsHas: 'secrets:has',
  secretsSet: 'secrets:set',
  secretsRemove: 'secrets:remove',
  secretsRemoveByPrefix: 'secrets:removeByPrefix',
  vaultStatus: 'vault:status',
  vaultSetup: 'vault:setup',
  vaultChange: 'vault:change',
  vaultUnlockAtStart: 'vault:unlockAtStart',
  vaultLock: 'vault:lock',
  vaultReset: 'vault:reset',
  vaultPrompt: 'vault:prompt',
  vaultPromptReply: 'vault:promptReply',
  vaultChanged: 'vault:changed',
  pickKeyFile: 'dialog:pickKeyFile',
  agentStatus: 'agent:status',
  agentInspectKey: 'agent:inspectKey',
  agentSavePassphrase: 'agent:savePassphrase',
  agentFindLocalKeys: 'agent:findLocalKeys',
  agentNewKeyDefaults: 'agent:newKeyDefaults',
  agentGenerateKey: 'agent:generateKey',
  agentPublicKey: 'agent:publicKey',
  pickNewKeyFile: 'dialog:pickNewKeyFile',
  pickDirectory: 'dialog:pickDirectory',
  pickFiles: 'dialog:pickFiles',
  sshConnect: 'ssh:connect',
  sshDisconnect: 'ssh:disconnect',
  sshOpenShell: 'ssh:openShell',
  sshCloseShell: 'ssh:closeShell',
  sshWrite: 'ssh:write',
  sshResize: 'ssh:resize',
  sshPromptReply: 'ssh:promptReply',
  sshData: 'ssh:data',
  sshShellClosed: 'ssh:shellClosed',
  sshStatus: 'ssh:status',
  sshStage: 'ssh:stage',
  sshPrompt: 'ssh:prompt',
  sshPromptCancel: 'ssh:promptCancel',
  sshSendPassword: 'ssh:sendPassword',
  sshPasswordPrompt: 'ssh:passwordPrompt',
  editorOpen: 'editor:open',
  editorExit: 'editor:exit',
  sessionLogDefaultDir: 'sessionLog:defaultDir',
  sessionLogPickDir: 'sessionLog:pickDir',
  sessionLogOpenDir: 'sessionLog:openDir',
  sessionLogError: 'sessionLog:error',
  appLogWrite: 'appLog:write',
  appLogDir: 'appLog:dir',
  appLogOpenDir: 'appLog:openDir',
  appLogExport: 'appLog:export',
  appLogShowExported: 'appLog:showExported',
  vncConnect: 'vnc:connect',
  vncClose: 'vnc:close',
  streamOpen: 'stream:open',
  serialList: 'serial:list',
  serialUpdate: 'serial:update',
  serialLines: 'serial:lines',
  serialBreak: 'serial:break',
  localSpawn: 'local:spawn',
  localShells: 'local:shells',
  actionsLoad: 'actions:load',
  actionsSave: 'actions:save',
  actionsCheck: 'actions:check',
  actionsRun: 'actions:run',
  actionsRunRemoting: 'actions:runRemoting',
  actionsDesktopFiles: 'actions:desktopFiles',
  actionsSavedSecrets: 'actions:savedSecrets',
  actionsPrepareSecrets: 'actions:prepareSecrets',
  actionsReleaseSecrets: 'actions:releaseSecrets',
  actionsForgetSecret: 'actions:forgetSecret',
  actionsSaveSecret: 'actions:saveSecret',
  actionsPickFiles: 'actions:pickFiles',
  actionsExit: 'actions:exit',
  rdpPrepare: 'rdp:prepare',
  rdpConnected: 'rdp:connected',
  rdpAuthFailed: 'rdp:authFailed',
  rdpClose: 'rdp:close',
  rdpError: 'rdp:error',
  rdpSaveBegin: 'rdp:saveBegin',
  rdpSaveCreate: 'rdp:saveCreate',
  rdpSaveWrite: 'rdp:saveWrite',
  rdpSaveClose: 'rdp:saveClose',
  rdpSaveEnd: 'rdp:saveEnd',
  rdpOpenFolder: 'rdp:openFolder',
  monitorStart: 'monitor:start',
  monitorStop: 'monitor:stop',
  monitorStats: 'monitor:stats',
  localFilesHome: 'localFiles:home',
  localFilesList: 'localFiles:list',
  localFilesMkdir: 'localFiles:mkdir',
  localFilesRename: 'localFiles:rename',
  localFilesTrash: 'localFiles:trash',
  localFilesPickProgram: 'localFiles:pickProgram',
  sftpHome: 'sftp:home',
  sftpList: 'sftp:list',
  sftpMkdir: 'sftp:mkdir',
  sftpRename: 'sftp:rename',
  sftpRemove: 'sftp:remove',
  sftpUpload: 'sftp:upload',
  sftpDownload: 'sftp:download',
  sftpConflicts: 'sftp:conflicts',
  sftpCancel: 'sftp:cancel',
  sftpPause: 'sftp:pause',
  sftpResume: 'sftp:resume',
  sftpForget: 'sftp:forget',
  sftpChmod: 'sftp:chmod',
  sftpCompare: 'sftp:compare',
  sftpSync: 'sftp:sync',
  sftpEditLocally: 'sftp:editLocally',
  sftpLocalEdit: 'sftp:localEdit',
  sftpSudoState: 'sftp:sudoState',
  sftpSudoEnable: 'sftp:sudoEnable',
  sftpSudoDisable: 'sftp:sudoDisable',
  sftpTransfer: 'sftp:transfer'
} as const
