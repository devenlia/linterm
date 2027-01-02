import type { AppFunction } from './appFunctions'
import { tk } from './i18n'

/**
 * Structure of the settings dialog: pages in the sidebar, sections on each page and the
 * settings in each section. The dialog takes labels from here, and the search runs over it,
 * so every setting the dialog shows needs an entry.
 */

export const SETTINGS_GROUPS = [
  { id: 'app', label: tk('Application') },
  { id: 'connections', label: tk('Connections') },
  { id: 'data', label: tk('Data') }
] as const
export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]['id']

export const SETTINGS_PAGES = [
  { id: 'general', group: 'app', label: tk('General') },
  { id: 'appearance', group: 'app', label: tk('Appearance') },
  { id: 'security', group: 'app', label: tk('Security') },
  { id: 'terminal', group: 'connections', label: tk('Terminal') },
  { id: 'credentials', group: 'connections', label: tk('Credentials') },
  { id: 'ssh', group: 'connections', label: tk('SSH') },
  { id: 'rdp', group: 'connections', label: tk('RDP') },
  { id: 'files', group: 'connections', label: tk('File browser') },
  { id: 'actions', group: 'connections', label: tk('Actions') },
  { id: 'logging', group: 'data', label: tk('Logging') },
  { id: 'sharing', group: 'data', label: tk('Shared sessions') }
] as const satisfies readonly {
  id: string
  group: SettingsGroupId
  label: string
}[]
export type SettingsPageId = (typeof SETTINGS_PAGES)[number]['id']

export const SETTINGS_SECTIONS = {
  language: { page: 'general', label: tk('Language') },
  startup: { page: 'general', label: tk('Startup'), needs: 'restoreTabs' },
  confirmations: { page: 'general', label: tk('Confirmations') },
  statusBar: { page: 'general', label: tk('Status bar'), needs: 'hostStats' },
  updates: { page: 'general', label: tk('Updates'), needs: 'updates' },
  theme: { page: 'appearance', label: tk('Theme') },
  tabs: { page: 'appearance', label: tk('Tabs') },
  defaultColors: { page: 'appearance', label: tk('Default colors') },
  sessionList: { page: 'appearance', label: tk('Session list') },
  passwords: { page: 'security', label: tk('Saved passwords'), needs: 'savedPasswords' },
  font: { page: 'terminal', label: tk('Font and colors') },
  cursor: { page: 'terminal', label: tk('Cursor') },
  mouse: { page: 'terminal', label: tk('Mouse and clipboard') },
  tabHeader: { page: 'terminal', label: tk('Session header') },
  scrollback: { page: 'terminal', label: tk('Scrollback') },
  localShell: { page: 'terminal', label: tk('Local terminal'), needs: 'localTerminal' },
  serialPorts: { page: 'terminal', label: tk('Serial ports'), needs: 'serialPorts' },
  credentialProfiles: { page: 'credentials', label: tk('Saved credentials'), needs: 'savedPasswords' },
  sshUsername: { page: 'ssh', label: tk('Default credentials'), needs: 'savedPasswords' },
  agent: { page: 'ssh', label: tk('SSH agent'), needs: 'sshKeys' },
  keys: { page: 'ssh', label: tk('Keys in LinTerm'), needs: 'sshKeys' },
  fallback: { page: 'ssh', label: tk('Fallback'), needs: 'sshKeys' },
  rdpUsername: { page: 'rdp', label: tk('Default credentials'), needs: 'savedPasswords' },
  rdpToken: { page: 'rdp', label: tk('Two-factor authentication') },
  rdpKeyboard: { page: 'rdp', label: tk('Keyboard'), needs: 'ownWindow' },
  filesLayout: { page: 'files', label: tk('Layout') },
  filesOpen: { page: 'files', label: tk('Opening files'), needs: 'fileEditors' },
  sudo: { page: 'files', label: tk('Sudo mode'), needs: 'sudoMode' },
  actionsLibrary: { page: 'actions', label: tk('Saved actions'), needs: 'actions' },
  actionsRun: { page: 'actions', label: tk('Running actions'), needs: 'actions' },
  sessionLogs: { page: 'logging', label: tk('Session logs'), needs: 'logs' },
  appLogs: { page: 'logging', label: tk('Application logs'), needs: 'logs' },
  sharedSources: { page: 'sharing', label: tk('Shared session files'), needs: 'sharedFiles' }
} as const satisfies Record<string, { page: SettingsPageId; label: string; needs?: AppFunction }>
export type SettingsSectionId = keyof typeof SETTINGS_SECTIONS

export interface SettingsItem {
  section: SettingsSectionId
  label: string
  /** Shown below the label unless the dialog shows a hint that depends on the state */
  hint?: string
  /** Additional search terms in English and German, e.g. synonyms */
  keywords?: readonly string[]
  /** Shown in the collapsed "Advanced" part of its section */
  advanced?: boolean
  /** Function that the setting belongs to, in addition to that of its section */
  needs?: AppFunction
}

export const SETTINGS_ITEMS = {
  language: {
    section: 'language',
    label: tk('Language'),
    keywords: ['locale', 'Sprache', 'English', 'Deutsch']
  },
  restoreTabs: {
    section: 'startup',
    label: tk('Open tabs from the last start'),
    keywords: ['restore', 'session', 'pinned', 'start', 'wiederherstellen', 'angepinnt', 'Programmstart']
  },
  confirmCloseConnected: {
    section: 'confirmations',
    label: tk('Confirm before closing tabs'),
    hint: tk('Only when a shell is still running in the tab')
  },
  confirmQuit: {
    section: 'confirmations',
    label: tk('Confirm before quitting'),
    hint: tk('Only when shells are still running'),
    needs: 'ownWindow'
  },
  showHostStats: {
    section: 'statusBar',
    label: tk('Show server load in the status bar'),
    hint: tk('CPU, memory, disk, load and network usage of the active server (Linux only)'),
    keywords: ['monitoring', 'CPU', 'RAM']
  },
  updateCheck: {
    section: 'updates',
    label: tk('Check for updates automatically'),
    hint: tk('Checks GitHub at startup and once a day. Updates are not downloaded or installed automatically.')
  },
  updateNow: { section: 'updates', label: tk('Check for updates now') },
  theme: {
    section: 'theme',
    label: tk('Theme'),
    keywords: ['dark', 'light', 'dunkel', 'hell', 'Design']
  },
  uiScale: {
    section: 'theme',
    label: tk('Interface size'),
    keywords: ['zoom', 'scale', 'Skalierung']
  },
  tabPosition: { section: 'tabs', label: tk('Tab position'), keywords: ['top bar', 'title', 'Leiste', 'oben'] },
  tabStyle: { section: 'tabs', label: tk('Tab style') },
  tabOverflow: { section: 'tabs', label: tk('When tabs do not fit'), keywords: ['overflow', 'scroll', 'dropdown', 'Überlauf', 'scrollen'] },
  sshColor: { section: 'defaultColors', label: tk('SSH'), keywords: ['color', 'Farbe'] },
  sftpColor: { section: 'defaultColors', label: tk('SFTP'), keywords: ['color', 'Farbe'] },
  rdpColor: { section: 'defaultColors', label: tk('RDP'), keywords: ['color', 'Farbe'] },
  localColor: { section: 'defaultColors', label: tk('Local terminal'), needs: 'localTerminal', keywords: ['color', 'Farbe'] },
  sessionTreeSort: {
    section: 'sessionList',
    label: tk('Sort order'),
    hint: tk('Manual order keeps the order set by drag and drop. Sorting does not change the saved order.'),
    keywords: ['sort', 'alphabetical', 'folders', 'sortieren', 'alphabetisch', 'Ordner', 'Reihenfolge']
  },
  masterPassword: {
    section: 'passwords',
    label: tk('Master password'),
    keywords: ['password', 'passphrase', 'encryption', 'keyring', 'Passwort', 'Verschlüsselung', 'Schlüsselbund']
  },
  masterPasswordAtStart: {
    section: 'passwords',
    label: tk('Request master password at startup'),
    hint: tk('When turned off, the master password is requested when a saved password is first used.'),
    keywords: ['start', 'unlock', 'entsperren', 'Programmstart']
  },
  masterPasswordAutoLock: {
    section: 'passwords',
    label: tk('Lock automatically'),
    hint: tk('After this time without using a saved password')
  },
  terminalTheme: {
    section: 'font',
    label: tk('Colors'),
    keywords: ['color scheme', 'Farbschema', 'Solarized', 'contrast']
  },
  fontFamily: {
    section: 'font',
    label: tk('Font'),
    keywords: ['Schriftart', 'monospace']
  },
  fontSize: { section: 'font', label: tk('Font size'), keywords: ['zoom'] },
  lineHeight: { section: 'font', label: tk('Line height'), advanced: true },
  letterSpacing: {
    section: 'font',
    label: tk('Letter spacing'),
    advanced: true
  },
  minimumContrastRatio: {
    section: 'font',
    label: tk('Minimum contrast'),
    hint: tk('Lightens or darkens text that is hard to read on its background.'),
    advanced: true,
    keywords: ['accessibility', 'Barrierefreiheit']
  },
  cursorStyle: { section: 'cursor', label: tk('Cursor style') },
  cursorBlink: { section: 'cursor', label: tk('Blinking cursor') },
  rightClickAction: {
    section: 'mouse',
    label: tk('Right click'),
    keywords: ['context menu', 'paste', 'Kontextmenü', 'einfügen']
  },
  copyOnSelect: {
    section: 'mouse',
    label: tk('Copy selected text automatically'),
    keywords: ['clipboard', 'Zwischenablage']
  },
  middleClickPaste: {
    section: 'mouse',
    label: tk('Middle click pastes'),
    keywords: ['clipboard', 'Zwischenablage']
  },
  showTabHeader: {
    section: 'tabHeader',
    label: tk('Show the session at the top after connecting'),
    hint: tk('Name, address and folder of the session. The header scrolls with the output and disappears when the terminal is cleared.'),
    keywords: ['welcome', 'banner', 'Willkommen', 'Kopfzeile']
  },
  scrollback: {
    section: 'scrollback',
    label: tk('Scrollback lines'),
    keywords: ['history', 'buffer', 'Verlauf', 'Puffer']
  },
  localShell: {
    section: 'localShell',
    label: tk('Shell'),
    keywords: ['bash', 'zsh', 'PowerShell', 'WSL', 'cmd']
  },
  showSerialPorts: {
    section: 'serialPorts',
    label: tk('Show serial ports in the sidebar'),
    hint: tk('USB devices with a serial port appear below the local terminal while they are plugged in.'),
    keywords: ['COM', 'USB', 'RS-232', 'console', 'tty', 'Seriell', 'Konsole', 'Schnittstelle']
  },
  credentials: {
    section: 'credentialProfiles',
    label: tk('Credentials'),
    keywords: ['username', 'password', 'domain', 'login', 'account', 'Benutzername', 'Passwort', 'Kennwort', 'Domäne', 'Anmeldung', 'Konto']
  },
  sshCredential: {
    section: 'sshUsername',
    label: tk('Default credentials'),
    keywords: ['username', 'password', 'login', 'Benutzername', 'Passwort', 'Anmeldung']
  },
  agentUseSystem: {
    section: 'agent',
    label: tk('Use system agent'),
    hint: tk('For example GNOME Keyring, ssh-agent, 1Password or KeePassXC'),
    keywords: ['ssh-agent', 'Pageant']
  },
  agentSocket: {
    section: 'agent',
    label: tk('Socket path'),
    hint: tk('Leave empty to detect automatically'),
    advanced: true,
    keywords: ['SSH_AUTH_SOCK']
  },
  agentKeys: {
    section: 'keys',
    label: tk('Key files'),
    keywords: ['private key', 'passphrase', 'id_ed25519', 'Schlüssel', 'Passphrase']
  },
  agentTryDefaultKeys: {
    section: 'fallback',
    label: tk('Try default keys from ~/.ssh'),
    hint: tk('As in OpenSSH, id_ed25519, id_ecdsa and id_rsa are tried if the agent provides no suitable key. Passphrases are requested once.')
  },
  rdpCredential: {
    section: 'rdpUsername',
    label: tk('Default credentials'),
    keywords: ['username', 'password', 'domain', 'login', 'Benutzername', 'Passwort', 'Domäne', 'Anmeldung']
  },
  rdpToken: {
    section: 'rdpToken',
    label: tk('Ask for a two-factor token'),
    hint: tk('Applies to RDP sessions with password login. Each session can override this setting.'),
    keywords: ['2FA', 'MFA', 'OTP', 'token format', 'Token-Format']
  },
  rdpCaptureSystemKeys: {
    section: 'rdpKeyboard',
    label: tk('Send system keys to the remote computer'),
    hint: tk(
      'While a remote desktop has the focus, key combinations such as the Windows key, Alt+Tab and Alt+F4 go to the remote computer and not to the local system. Ctrl+Alt+Del always stays local; press Ctrl+Alt+End to send it to the remote computer. On macOS, system shortcuts such as Cmd+Tab cannot be captured.'
    ),
    keywords: ['Windows key', 'Super', 'Alt+Tab', 'keyboard grab', 'shortcut', 'Windows-Taste', 'Tastenkombination']
  },
  sftpPosition: {
    section: 'filesLayout',
    label: tk('Position'),
    keywords: ['SFTP', 'sidebar', 'Seitenleiste']
  },
  filesLocalPane: {
    section: 'filesLayout',
    label: tk('Show files of this computer in file tabs'),
    hint: tk('Shown to the left of the files on the server. Narrow tabs show only the files on the server.'),
    keywords: ['SFTP', 'two panes', 'local', 'zweispaltig', 'lokal'],
    needs: 'localFiles'
  },
  sftpFileAction: {
    section: 'filesOpen',
    label: tk('Double-click on a file'),
    keywords: ['SFTP', 'download', 'herunterladen']
  },
  localEditor: {
    section: 'filesOpen',
    label: tk('Local program for editing'),
    hint: tk('Opens files with “Edit in local program”. Saved changes are uploaded automatically.'),
    keywords: ['SFTP', 'Notepad', 'VS Code', 'editor', 'edit', 'bearbeiten']
  },
  terminalEditor: {
    section: 'filesOpen',
    label: tk('Terminal editor'),
    hint: tk('Runs on the host in a new tab. The tab closes when the editor exits.'),
    keywords: ['vim', 'nano', 'edit', 'bearbeiten']
  },
  sudoWarning: {
    section: 'sudo',
    label: tk('Warn before sudo mode'),
    hint: tk('Show a risk notice before the file browser uses administrator rights'),
    keywords: ['root', 'administrator']
  },
  sessionLog: {
    section: 'sessionLogs',
    label: tk('Log all sessions'),
    hint: tk('Writes the terminal output of every SSH, Telnet, serial and command session to a file. Sessions can override this in their properties.'),
    keywords: ['log', 'logging', 'record', 'Protokoll', 'aufzeichnen']
  },
  sessionLogLocal: { section: 'sessionLogs', label: tk('Log local terminals'), keywords: ['log', 'Protokoll'] },
  sessionLogDir: { section: 'sessionLogs', label: tk('Folder'), keywords: ['log', 'directory', 'Verzeichnis'] },
  sessionLogFormat: { section: 'sessionLogs', label: tk('Format'), keywords: ['log', 'plain text', 'raw', 'Text'] },
  sessionLogTimestamps: { section: 'sessionLogs', label: tk('Time stamp on every line'), keywords: ['log', 'time', 'Zeit'] },
  sessionLogFileName: { section: 'sessionLogs', label: tk('File name'), advanced: true, keywords: ['log', 'Protokoll'] },
  sessionLogMaxSizeMb: {
    section: 'sessionLogs',
    label: tk('Maximum file size'),
    hint: tk('When this size is reached, the log continues in a new file.'),
    advanced: true,
    keywords: ['log', 'rotate', 'Protokoll']
  },
  appLogLevel: {
    section: 'appLogs',
    label: tk('Log level'),
    keywords: ['log', 'logging', 'debug', 'troubleshooting', 'diagnostics', 'Protokoll', 'Fehlersuche', 'Diagnose']
  },
  appLogDir: { section: 'appLogs', label: tk('Folder'), keywords: ['log', 'directory', 'Verzeichnis'] },
  appLogExport: {
    section: 'appLogs',
    label: tk('Redacted export'),
    hint: tk(
      'Host names, IP addresses, user names, session names, paths, URLs and key fingerprints are replaced by placeholders such as <host-1>. Review the file before you pass it on.'
    ),
    keywords: ['log', 'export', 'support', 'privacy', 'anonymize', 'Protokoll', 'Datenschutz', 'anonymisieren']
  },
  actions: {
    section: 'actionsLibrary',
    label: tk('Actions'),
    keywords: ['script', 'automation', 'template', 'parameter', 'Skript', 'Automatisierung', 'Vorlage']
  },
  actionsRun: {
    section: 'actionsRun',
    label: tk('Running actions'),
    keywords: ['run', 'right-click', 'context menu', 'toolbar', 'ausführen', 'Rechtsklick', 'Kontextmenü', 'Symbolleiste']
  },
  sharedSources: {
    section: 'sharedSources',
    label: tk('Shared session files'),
    keywords: ['network drive', 'team', 'share', 'trust', 'trusted', 'Netzlaufwerk', 'gemeinsam', 'teilen', 'vertrauen', 'vertrauenswürdig']
  }
} as const satisfies Record<string, SettingsItem>
export type SettingsItemId = keyof typeof SETTINGS_ITEMS

export function itemPage(id: SettingsItemId): SettingsPageId {
  return SETTINGS_SECTIONS[SETTINGS_ITEMS[id].section].page
}

/** Settings that have an effect where the functions in `missing` do not exist */
export function availableSettings(missing: readonly AppFunction[]): Set<SettingsItemId> {
  const exists = (needs?: AppFunction): boolean => !needs || !missing.includes(needs)
  const items = Object.entries(SETTINGS_ITEMS) as [SettingsItemId, SettingsItem][]
  const sections: Record<SettingsSectionId, { page: SettingsPageId; needs?: AppFunction }> = SETTINGS_SECTIONS
  return new Set(items.filter(([, item]) => exists(item.needs) && exists(sections[item.section].needs)).map(([id]) => id))
}

function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * Settings that match a search. Every word of the query must appear in the label, hint,
 * section, page or keywords, in the displayed language or in English.
 * Returns null for an empty query (nothing is filtered).
 */
export function searchSettings(query: string, translate: (text: string) => string): Set<SettingsItemId> | null {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  const pageLabel = new Map<string, string>(SETTINGS_PAGES.map((p) => [p.id, p.label]))
  const found = new Set<SettingsItemId>()
  for (const [id, item] of Object.entries(SETTINGS_ITEMS) as [SettingsItemId, SettingsItem][]) {
    const section = SETTINGS_SECTIONS[item.section]
    const texts = [item.label, item.hint ?? '', section.label, pageLabel.get(section.page) ?? '']
    const haystack = normalize([...texts, ...texts.map((x) => (x ? translate(x) : '')), ...(item.keywords ?? [])].join('\n'))
    if (words.every((w) => haystack.includes(w))) found.add(id)
  }
  return found
}
