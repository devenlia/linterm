import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC, type LinTermApi, type Unsubscribe } from '@shared/api'

function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): Unsubscribe {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const invoke = ipcRenderer.invoke.bind(ipcRenderer)
const send = ipcRenderer.send.bind(ipcRenderer)

const api: LinTermApi = {
  platform: process.platform,
  testMode: process.argv.includes('--linterm-e2e'),
  missing: [],

  app: {
    version: () => invoke(IPC.appVersion),
    openExternal: (url) => invoke(IPC.openExternal, url),
    checkUpdate: () => invoke(IPC.updateCheck),
    onResumed: (cb) => subscribe(IPC.appResumed, cb)
  },

  window: {
    close: () => send(IPC.winClose),
    setTheme: (theme) => send(IPC.winSetTheme, theme),
    setFullScreen: (on) => invoke(IPC.winSetFullScreen, on),
    isFullScreen: () => invoke(IPC.winIsFullScreen),
    onFullScreenChange: (cb) => subscribe(IPC.winFullScreenChanged, cb)
  },

  clipboard: {
    readText: (kind) => invoke(IPC.clipRead, kind),
    writeText: (text, kind) => invoke(IPC.clipWrite, text, kind),
    readRich: () => invoke(IPC.clipReadRich)
  },

  sessions: {
    load: () => invoke(IPC.sessionsLoad),
    save: (data) => invoke(IPC.sessionsSave, data),
    exportToFile: (folderId) => invoke(IPC.sessionsExport, folderId),
    importFromFile: () => invoke(IPC.sessionsImport),
    importSshConfig: () => invoke(IPC.sessionsImportSshConfig)
  },

  shared: {
    list: () => invoke(IPC.sharedList),
    apply: (sourceId, op) => invoke(IPC.sharedApply, sourceId, op),
    refresh: () => invoke(IPC.sharedRefresh),
    pickFile: () => invoke(IPC.sharedPickFile),
    createFile: () => invoke(IPC.sharedCreateFile),
    onChanged: (cb) => subscribe(IPC.sharedChanged, cb)
  },

  settings: {
    load: () => invoke(IPC.settingsLoad),
    save: (data) => invoke(IPC.settingsSave, data)
  },

  policy: {
    state: () => invoke(IPC.policyState),
    onChanged: (cb) => subscribe(IPC.policyChanged, cb)
  },

  workspace: {
    load: () => invoke(IPC.workspaceLoad),
    save: (data) => invoke(IPC.workspaceSave, data)
  },

  secrets: {
    info: () => invoke(IPC.secretsInfo),
    has: (id) => invoke(IPC.secretsHas, id),
    set: (id, kind, value) => invoke(IPC.secretsSet, id, kind, value),
    remove: (id, kind) => invoke(IPC.secretsRemove, id, kind),
    removeByPrefix: (prefix) => invoke(IPC.secretsRemoveByPrefix, prefix)
  },

  vault: {
    status: () => invoke(IPC.vaultStatus),
    setup: (master) => invoke(IPC.vaultSetup, master),
    change: (oldMaster, newMaster) => invoke(IPC.vaultChange, oldMaster, newMaster),
    unlockAtStart: () => invoke(IPC.vaultUnlockAtStart),
    lock: () => invoke(IPC.vaultLock),
    reset: () => invoke(IPC.vaultReset),
    respondPrompt: (requestId, response) => send(IPC.vaultPromptReply, requestId, response),
    onPrompt: (cb) => subscribe(IPC.vaultPrompt, cb),
    onChanged: (cb) => subscribe(IPC.vaultChanged, cb)
  },

  agent: {
    status: () => invoke(IPC.agentStatus),
    inspectKey: (path) => invoke(IPC.agentInspectKey, path),
    savePassphrase: (keyId, path, passphrase) => invoke(IPC.agentSavePassphrase, keyId, path, passphrase),
    findLocalKeys: () => invoke(IPC.agentFindLocalKeys),
    newKeyDefaults: () => invoke(IPC.agentNewKeyDefaults),
    generateKey: (req) => invoke(IPC.agentGenerateKey, req),
    publicKey: (path, passphrase) => invoke(IPC.agentPublicKey, path, passphrase)
  },

  dialog: {
    pickKeyFile: () => invoke(IPC.pickKeyFile),
    pickNewKeyFile: (path) => invoke(IPC.pickNewKeyFile, path),
    pickDirectory: () => invoke(IPC.pickDirectory),
    pickFiles: () => invoke(IPC.pickFiles)
  },

  files: {
    pathForFile: (file) => webUtils.getPathForFile(file)
  },

  ssh: {
    connect: (connId, sessionId, override) => invoke(IPC.sshConnect, connId, sessionId, override),
    disconnect: (connId) => invoke(IPC.sshDisconnect, connId),
    openShell: (connId, paneId, cols, rows, runStartup) =>
      invoke(IPC.sshOpenShell, connId, paneId, cols, rows, runStartup),
    closeShell: (paneId) => send(IPC.sshCloseShell, paneId),
    write: (paneId, data) => send(IPC.sshWrite, paneId, data),
    resize: (paneId, cols, rows) => send(IPC.sshResize, paneId, cols, rows),
    respondPrompt: (requestId, response) => send(IPC.sshPromptReply, requestId, response),
    onData: (cb) => subscribe(IPC.sshData, cb),
    onShellClosed: (cb) => subscribe(IPC.sshShellClosed, cb),
    onStatus: (cb) => subscribe(IPC.sshStatus, cb),
    onStage: (cb) => subscribe(IPC.sshStage, cb),
    onPrompt: (cb) => subscribe(IPC.sshPrompt, cb),
    onPromptCancel: (cb) => subscribe(IPC.sshPromptCancel, cb),
    sendPassword: (paneId) => invoke(IPC.sshSendPassword, paneId),
    onPasswordPrompt: (cb) => subscribe(IPC.sshPasswordPrompt, cb)
  },

  sessionLog: {
    defaultDir: () => invoke(IPC.sessionLogDefaultDir),
    pickDir: () => invoke(IPC.sessionLogPickDir),
    openDir: () => invoke(IPC.sessionLogOpenDir),
    onError: (cb) => subscribe(IPC.sessionLogError, cb)
  },
  appLog: {
    write: (level, scope, msg, data) => send(IPC.appLogWrite, level, scope, msg, data),
    dir: () => invoke(IPC.appLogDir),
    openDir: () => invoke(IPC.appLogOpenDir),
    exportRedacted: () => invoke(IPC.appLogExport),
    showExported: () => invoke(IPC.appLogShowExported)
  },

  rdp: {
    prepare: (connId, sessionId, retry) => invoke(IPC.rdpPrepare, connId, sessionId, retry),
    connected: (connId) => send(IPC.rdpConnected, connId),
    authFailed: (connId) => send(IPC.rdpAuthFailed, connId),
    close: (connId) => send(IPC.rdpClose, connId),
    onError: (cb) => subscribe(IPC.rdpError, cb),
    saveBegin: () => invoke(IPC.rdpSaveBegin),
    saveCreate: (saveId, parts, directory) => invoke(IPC.rdpSaveCreate, saveId, parts, directory),
    saveWrite: (fileId, data) => invoke(IPC.rdpSaveWrite, fileId, data),
    saveClose: (fileId, ok) => invoke(IPC.rdpSaveClose, fileId, ok),
    saveEnd: (saveId) => invoke(IPC.rdpSaveEnd, saveId),
    openFolder: (saveId) => invoke(IPC.rdpOpenFolder, saveId)
  },

  actions: {
    load: () => invoke(IPC.actionsLoad),
    save: (data) => invoke(IPC.actionsSave, data),
    check: (actionId) => invoke(IPC.actionsCheck, actionId),
    run: (connId, paneId, actionId, params, secretsToken, cols, rows) => invoke(IPC.actionsRun, connId, paneId, actionId, params, secretsToken, cols, rows),
    runRemoting: (connId, sessionId, paneId, actionId, params, secretsToken) =>
      invoke(IPC.actionsRunRemoting, connId, sessionId, paneId, actionId, params, secretsToken),
    desktopFiles: (actionId, sessionId, params) => invoke(IPC.actionsDesktopFiles, actionId, sessionId, params),
    savedSecrets: (actionId) => invoke(IPC.actionsSavedSecrets, actionId),
    prepareSecrets: (actionId, values, save) => invoke(IPC.actionsPrepareSecrets, actionId, values, save),
    releaseSecrets: (token) => send(IPC.actionsReleaseSecrets, token),
    forgetSecret: (actionId, name) => invoke(IPC.actionsForgetSecret, actionId, name),
    saveSecret: (actionId, name, value) => invoke(IPC.actionsSaveSecret, actionId, name, value),
    pickFiles: () => invoke(IPC.actionsPickFiles),
    onExit: (cb) => subscribe(IPC.actionsExit, cb)
  },

  editor: {
    open: (connId, paneId, path, sudo, cols, rows) => invoke(IPC.editorOpen, connId, paneId, path, sudo, cols, rows),
    onExit: (cb) => subscribe(IPC.editorExit, cb)
  },

  vnc: {
    connect: (connId, sessionId) => invoke(IPC.vncConnect, connId, sessionId),
    close: (connId) => ipcRenderer.send(IPC.vncClose, connId)
  },

  stream: {
    open: (connId, paneId, source, cols, rows) => invoke(IPC.streamOpen, connId, paneId, source, cols, rows)
  },

  serial: {
    list: () => invoke(IPC.serialList),
    update: (paneId, options) => invoke(IPC.serialUpdate, paneId, options),
    setLines: (paneId, dtr, rts) => invoke(IPC.serialLines, paneId, dtr, rts),
    sendBreak: (paneId) => invoke(IPC.serialBreak, paneId)
  },

  local: {
    spawn: (paneId, cols, rows, shellId) => invoke(IPC.localSpawn, paneId, cols, rows, shellId ?? ''),
    shells: () => invoke(IPC.localShells)
  },

  monitor: {
    start: (connId, local) => send(IPC.monitorStart, connId, !!local),
    stop: (connId) => send(IPC.monitorStop, connId),
    onStats: (cb) => subscribe(IPC.monitorStats, cb)
  },

  localFiles: {
    home: () => invoke(IPC.localFilesHome),
    list: (path) => invoke(IPC.localFilesList, path),
    mkdir: (dir, name) => invoke(IPC.localFilesMkdir, dir, name),
    rename: (path, name) => invoke(IPC.localFilesRename, path, name),
    trash: (paths) => invoke(IPC.localFilesTrash, paths),
    pickProgram: () => invoke(IPC.localFilesPickProgram)
  },

  sftp: {
    home: (connId) => invoke(IPC.sftpHome, connId),
    list: (connId, path) => invoke(IPC.sftpList, connId, path),
    mkdir: (connId, path) => invoke(IPC.sftpMkdir, connId, path),
    rename: (connId, from, to) => invoke(IPC.sftpRename, connId, from, to),
    remove: (connId, paths) => invoke(IPC.sftpRemove, connId, paths),
    upload: (connId, localPaths, remoteDir, options) => invoke(IPC.sftpUpload, connId, localPaths, remoteDir, options),
    download: (connId, remotePaths, localDir, options) => invoke(IPC.sftpDownload, connId, remotePaths, localDir, options),
    conflicts: (connId, direction, sources, targetDir) => invoke(IPC.sftpConflicts, connId, direction, sources, targetDir),
    cancelTransfer: (id) => send(IPC.sftpCancel, id),
    pauseTransfer: (id) => send(IPC.sftpPause, id),
    resumeTransfer: (id) => send(IPC.sftpResume, id),
    forgetTransfers: (ids) => send(IPC.sftpForget, ids),
    chmod: (connId, paths, mode, recursive) => invoke(IPC.sftpChmod, connId, paths, mode, recursive),
    compare: (connId, localDir, remoteDir) => invoke(IPC.sftpCompare, connId, localDir, remoteDir),
    sync: (connId, localDir, remoteDir, items) => invoke(IPC.sftpSync, connId, localDir, remoteDir, items),
    editLocally: (connId, path) => invoke(IPC.sftpEditLocally, connId, path),
    onLocalEdit: (cb) => subscribe(IPC.sftpLocalEdit, cb),
    sudoState: (connId) => invoke(IPC.sftpSudoState, connId),
    sudoEnable: (connId, password, save) => invoke(IPC.sftpSudoEnable, connId, password, save),
    sudoDisable: (connId) => invoke(IPC.sftpSudoDisable, connId),
    onTransfer: (cb) => subscribe(IPC.sftpTransfer, cb)
  }
}

contextBridge.exposeInMainWorld('linterm', api)
