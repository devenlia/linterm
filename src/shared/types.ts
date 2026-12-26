import { z } from 'zod'
import { LANGUAGES } from './i18n'
import { SHELL_ID_MAX } from './shells'
import { DEVICE_KEY_MAX, SERIAL_DEVICES_MAX, SerialOptionsSchema, TerminalInputSchema } from './serial'
import { BUNDLED_FONT, FONT_SIZE_DEFAULT, FONT_SIZE_MAX, FONT_SIZE_MIN, LETTER_SPACING_MAX, LETTER_SPACING_MIN } from './fonts'
import { DEFAULT_EDITOR, isValidEditorCommand } from './editor'
import { DEFAULT_LOG_LEVEL, LOG_LEVELS } from './appLog'
import { DEFAULT_LOG_FILE_NAME, DEFAULT_LOG_SIZE_MB, isValidLogFileName, SESSION_LOG_FORMATS, SESSION_LOG_MODES } from './sessionLog'

/* ------------------------------------------------------------------ */
/* Sessions & Baum                                                     */
/* ------------------------------------------------------------------ */

/** Orders of the session list; the saved order of sessions.json is kept in every case */
export const TREE_SORTS = ['name-sessions-first', 'name-folders-first', 'manual'] as const
export type TreeSort = (typeof TREE_SORTS)[number]

const AUTH_METHODS = ['password', 'key', 'agent'] as const
export type AuthMethod = (typeof AUTH_METHODS)[number]

export const SESSION_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink'
] as const
export type SessionColor = (typeof SESSION_COLORS)[number]

/** What has a default color in the settings */
export type ColorTarget = 'ssh' | 'sftp' | 'rdp' | 'local'

/** 'sftp': an SSH connection that shows files instead of a terminal; older versions open such a session as SSH */
export const PROTOCOLS = ['ssh', 'sftp', 'rdp', 'vnc', 'telnet', 'serial', 'command'] as const
export type Protocol = (typeof PROTOCOLS)[number]
/** The protocol whose default credentials a session uses: SFTP sessions sign in like SSH sessions; null: none */
export type LoginProtocol = 'ssh' | 'rdp'
export const loginProtocol = (protocol: Protocol): LoginProtocol | null =>
  protocol === 'rdp' ? 'rdp' : protocol === 'ssh' || protocol === 'sftp' ? 'ssh' : null

/** The default color a tab or session uses: that of the most similar type with a setting */
export function colorTarget(kind: Protocol | 'local' | 'remoting'): ColorTarget {
  if (kind === 'rdp' || kind === 'vnc' || kind === 'remoting') return 'rdp'
  if (kind === 'local' || kind === 'command') return 'local'
  return kind === 'sftp' ? 'sftp' : 'ssh'
}

/** Port that is used unless the session sets another one; serial ports and commands have none */
export const DEFAULT_PORTS: Record<Protocol, number> = { ssh: 22, sftp: 22, rdp: 3389, vnc: 5900, telnet: 23, serial: 1, command: 1 }

/** Whether the target of a session is a host in the network */
export function hasHost(protocol: Protocol): boolean {
  return protocol !== 'serial' && protocol !== 'command'
}
/** `host` of sessions that run a command: this computer */
export const COMMAND_HOST = 'localhost'
export const COMMAND_MAX = 8000

export const RDP_RESOLUTIONS = ['dynamic', 'fullscreen', '1920x1080', '1600x900', '1366x768', '1280x720'] as const
export type RdpResolution = (typeof RDP_RESOLUTIONS)[number]

/**
 * RDP: where a two-factor token is added to the credentials. Some two-factor solutions for Windows
 * expect the one-time token as part of the username or password, e.g. "alice,123456".
 */
const RdpTokenFormatSchema = z.object({
  target: z.enum(['username', 'password']).catch('username'),
  position: z.enum(['end', 'start']).catch('end'),
  /** Characters between the username or password and the token; may be empty */
  separator: z.string().max(16).regex(/^[^\p{Cc}]*$/u).catch('')
})
export type RdpTokenFormat = z.infer<typeof RdpTokenFormatSchema>
export const DEFAULT_RDP_TOKEN_FORMAT: RdpTokenFormat = { target: 'username', position: 'end', separator: '' }
/** Per session: 'default' as in the settings, 'on' ask for a token, 'off' do not ask */
const RDP_TOKEN_MODES = ['default', 'on', 'off'] as const
export type RdpTokenMode = (typeof RDP_TOKEN_MODES)[number]

export const SessionConfigSchema = z.object({
  /** Fehlt bei älteren Sessions → SSH */
  protocol: z.enum(PROTOCOLS).catch('ssh'),
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65535),
  username: z.string().trim(),
  auth: z.enum(AUTH_METHODS),
  keyPath: z.string().optional(),
  /** Missing: the default color of the protocol from the settings (also for 'none' of earlier versions) */
  color: z.enum(SESSION_COLORS).optional().catch(undefined),
  keepaliveSec: z.number().int().min(0).max(3600).catch(30),
  startDir: z.string().optional(),
  startCommand: z.string().optional(),
  notes: z.string().optional(),
  /* RDP */
  domain: z.string().optional(),
  rdpResolution: z.enum(RDP_RESOLUTIONS).catch('dynamic'),
  rdpClipboard: z.boolean().catch(true),
  rdpShareHome: z.boolean().catch(false),
  /**
   * Sign in on the logon screen of the server instead of with a password from LinTerm: no network level
   * authentication (NLA/CredSSP), so sign-in methods of the server such as two-factor authentication work.
   * Missing in older sessions → password.
   */
  rdpServerLogon: z.boolean().optional().catch(undefined),
  /** Ask for a two-factor token when connecting; missing → as in the settings */
  rdpToken: z.enum(RDP_TOKEN_MODES).optional().catch(undefined),
  /** Own token format of this session; missing → format from the settings */
  rdpTokenFormat: RdpTokenFormatSchema.optional().catch(undefined),
  /** SSH: write a session log; missing → as in the settings */
  sessionLog: z.enum(SESSION_LOG_MODES).optional().catch(undefined),
  /**
   * ID of a credential profile from the settings that this session signs in with. Missing → the username of the
   * session, or the default credentials of the protocol if it has none. Unknown IDs (e.g. a deleted profile or a
   * shared session from another user) count as missing.
   */
  credential: z.string().max(64).optional().catch(undefined),
  /** Serial port (`host` is the name of the port): speed, framing and terminal input */
  serial: SerialOptionsSchema.optional().catch(undefined),
  /** Serial port: the device, which is found again when it gets another port name */
  serialDevice: z.string().max(DEVICE_KEY_MAX).optional().catch(undefined),
  /** Telnet: send and receive all bytes unchanged, without the Telnet protocol */
  telnetRaw: z.boolean().optional().catch(undefined),
  /** Telnet: terminal input */
  telnetInput: TerminalInputSchema.optional().catch(undefined),
  /** VNC: show the desktop without sending keys and mouse movements */
  vncViewOnly: z.boolean().optional().catch(undefined),
  /** VNC: do not share the clipboard; missing → shared */
  vncNoClipboard: z.boolean().optional().catch(undefined),
  /** Command: program with its arguments, started on this computer without a shell (see shared/commandLine.ts) */
  command: z.string().max(COMMAND_MAX).optional().catch(undefined),
  /** Command: imported from a file, the user has to allow it before it runs for the first time */
  commandImported: z.boolean().optional().catch(undefined)
})
export type SessionConfig = z.infer<typeof SessionConfigSchema>

export interface FolderNode {
  id: string
  kind: 'folder'
  name: string
  children: TreeNode[]
}

export interface SessionNode {
  id: string
  kind: 'session'
  name: string
  config: SessionConfig
}

export type TreeNode = FolderNode | SessionNode

const IdSchema = z.string().min(1)
const NameSchema = z.string()

export const TreeNodeSchema: z.ZodType<TreeNode> = z.lazy(() =>
  z.union([
    z.object({
      id: IdSchema,
      kind: z.literal('folder'),
      name: NameSchema,
      children: z.array(TreeNodeSchema)
    }),
    z.object({
      id: IdSchema,
      kind: z.literal('session'),
      name: NameSchema,
      config: SessionConfigSchema
    })
  ])
)

export const SessionsFileSchema = z.object({
  version: z.literal(1),
  tree: z.array(TreeNodeSchema),
  openFolders: z.array(z.string()).catch([])
})
export type SessionsFile = z.infer<typeof SessionsFileSchema>

export const DEFAULT_SESSIONS_FILE: SessionsFile = { version: 1, tree: [], openFolders: [] }

/* ------------------------------------------------------------------ */
/* Einstellungen                                                       */
/* ------------------------------------------------------------------ */

export const TERMINAL_THEMES = [
  'auto',
  'graphite',
  'paper',
  'midnight',
  'solarized-dark',
  'solarized-light',
  'contrast-dark',
  'contrast-light'
] as const
export type TerminalThemeName = (typeof TERMINAL_THEMES)[number]

const AgentKeySchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  /** Anzeige (z. B. Kommentar aus dem Schlüssel) */
  label: z.string().catch(''),
  fingerprint: z.string().catch('')
})
export type AgentKey = z.infer<typeof AgentKeySchema>

/** ID, unter der die Passphrase eines LinTerm-Schlüssels im Schlüsselbund liegt. */
export const agentKeySecretId = (keyId: string): string => `agentkey:${keyId}`
/** ID für die Passphrase eines Standardschlüssels aus ~/.ssh */
export const defaultKeySecretId = (path: string): string => `defaultkey:${path}`

/** Largest private key file that is read */
export const KEY_FILE_MAX_BYTES = 1024 * 1024

/**
 * A path on another computer, e.g. "\\host\share\key" or "//host/share/key". Opening one on Windows signs in to
 * that host with the Windows account, so key paths from shared or imported sessions must not point there.
 */
export function isNetworkPath(path: string): boolean {
  return /^[\\/]{2}/.test(path.trim())
}

export const SHARED_SOURCES_MAX = 20

/** A shared session file on a network drive (see sharedSessions.ts) */
const SharedSourceSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  path: z.string().trim().min(1).max(4096),
  /** Shown as the name of the top-level folder; empty: the file name */
  name: z.string().trim().max(200).catch(''),
  /**
   * The user trusts everyone who can change the file: its sessions use the saved password of the default
   * credentials, run their start commands without asking and may use key files on other computers, like the
   * user's own sessions. Off by default (see isUntrustedShared).
   */
  trusted: z.boolean().optional().catch(undefined)
})
export type SharedSource = z.infer<typeof SharedSourceSchema>

export const CREDENTIAL_PROFILES_MAX = 50
const CREDENTIAL_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/

/**
 * Login data that several sessions share, e.g. a domain account. The password is not part of the settings:
 * it is kept in the saved passwords under `credentialSecretId(id)`.
 */
const CredentialProfileSchema = z.object({
  id: z.string().regex(CREDENTIAL_ID_PATTERN),
  /** Shown in lists; empty: the username */
  name: z.string().trim().max(200).catch(''),
  username: z.string().trim().min(1).max(200),
  /** Windows domain for RDP sessions, e.g. CORP; empty: none */
  domain: z.string().trim().max(200).catch('')
})
export type CredentialProfile = z.infer<typeof CredentialProfileSchema>

/** ID under which the password of a credential profile is saved */
export const credentialSecretId = (profileId: string): string => `credential:${profileId}`

export const SettingsObjectSchema = z.object({
  /** Sprache der Oberfläche; 'system' = Sprache des Betriebssystems */
  language: z.enum(LANGUAGES).catch('system'),
  /** Credential profiles; invalid entries and duplicate IDs are left out */
  credentials: z
    .array(z.unknown())
    .catch([])
    .transform((list) => {
      const seen = new Set<string>()
      return list
        .map((x) => CredentialProfileSchema.safeParse(x))
        .flatMap((r) => (r.success && !seen.has(r.data.id) && seen.add(r.data.id) ? [r.data] : []))
        .slice(0, CREDENTIAL_PROFILES_MAX)
    }),
  /** Profile used by SSH sessions without their own username; empty or unknown: the username is requested when connecting */
  sshCredential: z.string().max(64).catch(''),
  /** Profile used by RDP sessions without their own username; empty or unknown: the username is requested when connecting */
  rdpCredential: z.string().max(64).catch(''),
  /** RDP sessions with password login ask for a two-factor token, unless the session sets otherwise */
  rdpToken: z.boolean().catch(false),
  rdpTokenFormat: RdpTokenFormatSchema.catch(() => ({ ...DEFAULT_RDP_TOKEN_FORMAT })),
  /** While a remote desktop has the focus, system keys such as the Windows key go to the remote computer */
  rdpCaptureSystemKeys: z.boolean().catch(true),
  /** System-Agent (z. B. GNOME-Schlüsselbund) verwenden */
  agentUseSystem: z.boolean().catch(true),
  /** Eigener Agent-Socket; leer = automatisch erkennen */
  agentSocket: z.string().trim().max(1000).catch(''),
  /** Von LinTerm verwaltete Schlüssel für Agent-Sessions */
  agentKeys: z.array(AgentKeySchema).catch([]),
  /** Wie OpenSSH: Standardschlüssel aus ~/.ssh (id_ed25519, id_rsa …) automatisch probieren */
  agentTryDefaultKeys: z.boolean().catch(true),
  theme: z.enum(['system', 'light', 'dark']).catch('system'),
  terminalTheme: z.enum(TERMINAL_THEMES).catch('auto'),
  fontSize: z.number().int().min(FONT_SIZE_MIN).max(FONT_SIZE_MAX).catch(FONT_SIZE_DEFAULT),
  fontFamily: z.string().min(1).catch(BUNDLED_FONT),
  /** Terminal line height as a multiple of the font size */
  lineHeight: z.number().min(1).max(2).catch(1),
  /** Additional space between characters in the terminal, in pixels */
  letterSpacing: z.number().int().min(LETTER_SPACING_MIN).max(LETTER_SPACING_MAX).catch(0),
  /** Text in the terminal is lightened or darkened to reach this contrast ratio; 1 means no adjustment */
  minimumContrastRatio: z.number().min(1).max(21).catch(1),
  /** Scale of the whole user interface in percent */
  uiScale: z.number().int().min(50).max(200).catch(100),
  cursorStyle: z.enum(['block', 'bar', 'underline']).catch('block'),
  cursorBlink: z.boolean().catch(true),
  /** Name and address of the session at the top of a tab after connecting (SSH) */
  showTabHeader: z.boolean().catch(true),
  scrollback: z.number().int().min(100).max(200000).catch(10000),
  copyOnSelect: z.boolean().catch(true),
  /** Right click in the terminal: context menu or paste directly */
  rightClickAction: z.enum(['menu', 'paste']).catch('menu'),
  /** Mittlere Maustaste fügt ein (Linux: zuletzt markierter Text) */
  middleClickPaste: z.boolean().catch(true),
  /**
   * Shell for new local terminals: an ID from the detected shells (see shared/shells.ts).
   * Empty: the default shell of the user ($SHELL, or Windows PowerShell on Windows).
   */
  localShell: z.string().trim().max(SHELL_ID_MAX).catch(''),
  /** Show serial ports of USB devices below the local terminal while they are plugged in */
  showSerialPorts: z.boolean().catch(true),
  /** Settings last used for a serial device (key: see SerialPort.deviceKey), newest last */
  serialDevices: z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((all) =>
      Object.fromEntries(
        Object.entries(all)
          .flatMap(([key, value]) => {
            const r = SerialOptionsSchema.safeParse(value)
            return r.success && key.length <= DEVICE_KEY_MAX ? [[key, r.data] as const] : []
          })
          .slice(-SERIAL_DEVICES_MAX)
      )
    ),
  /** Vor dem Schließen eines Tabs mit laufender Shell fragen */
  confirmCloseConnected: z.boolean().catch(true),
  /** Vor dem Beenden der App mit laufenden Shells fragen */
  confirmQuit: z.boolean().catch(true),
  /** Show the risks before sudo mode is turned on in the file browser */
  sudoWarning: z.boolean().catch(true),
  sidebarVisible: z.boolean().catch(true),
  sidebarWidth: z.number().min(180).max(600).catch(260),
  sftpWidth: z.number().min(220).max(900).catch(340),
  /** Where the file browser opens: right of the terminals, or in the sidebar in place of the session list */
  sftpPosition: z.enum(['right', 'sidebar']).catch('right'),
  /** Order of the session list: by name (sessions or folders first) or the order set by drag and drop */
  sessionTreeSort: z.enum(TREE_SORTS).catch('name-sessions-first'),
  showHiddenFiles: z.boolean().catch(false),
  /** Double-click (or Enter) on a remote file: open it in a terminal editor, in a local program, or download it */
  sftpFileAction: z.enum(['editor', 'local', 'download']).catch('editor'),
  /** Program on this computer that edits remote files (path to the program); empty: the default text editor */
  localEditor: z.string().trim().max(1000).catch(''),
  /** File tabs show the files of this computer next to those of the server */
  filesLocalPane: z.boolean().catch(true),
  /** Command of the terminal editor on the server, e.g. nano or vim; '$EDITOR' is the default editor of the server */
  terminalEditor: z.string().trim().refine(isValidEditorCommand).catch(DEFAULT_EDITOR),
  /** Colors of sessions without a color of their own, and of local terminals */
  sshColor: z.enum(SESSION_COLORS).catch('gray'),
  sftpColor: z.enum(SESSION_COLORS).catch('gray'),
  rdpColor: z.enum(SESSION_COLORS).catch('blue'),
  localColor: z.enum(SESSION_COLORS).catch('teal'),
  /** Tabs je Gruppe als Leiste oder als kompaktes Menü */
  tabStyle: z.enum(['tabs', 'menu']).catch('tabs'),
  /** Tabs that do not fit into the bar: scroll the bar, or list them in a menu at its end */
  tabOverflow: z.enum(['scroll', 'menu']).catch('scroll'),
  /** Tabs opened again at startup: all, only the pinned ones, or none */
  restoreTabs: z.enum(['all', 'pinned', 'off']).catch('pinned'),
  /** Statusleiste mit Auslastung des Servers */
  showHostStats: z.boolean().catch(true),
  /** Look for new versions on GitHub; 'ask' = not decided yet, the user is asked once at startup */
  updateCheck: z.enum(['ask', 'on', 'off']).catch('ask'),
  /** Write the terminal output of every SSH session to a log file, unless a session sets otherwise */
  sessionLog: z.boolean().catch(false),
  /** Also log local terminals */
  sessionLogLocal: z.boolean().catch(false),
  /** Folder for session logs; empty: "session-logs" in the user data folder */
  sessionLogDir: z.string().trim().max(1000).catch(''),
  /** Name of a log file relative to the folder, with placeholders such as {session} and {date} */
  sessionLogFileName: z.string().trim().refine(isValidLogFileName).catch(DEFAULT_LOG_FILE_NAME),
  sessionLogFormat: z.enum(SESSION_LOG_FORMATS).catch('text'),
  /** Plain text logs: start every line with the date and time */
  sessionLogTimestamps: z.boolean().catch(false),
  /** A log continues in a new file when it reaches this size in MB; 0 = no limit */
  sessionLogMaxSizeMb: z.number().int().min(0).max(100_000).catch(DEFAULT_LOG_SIZE_MB),
  /** Application log (what LinTerm does, for troubleshooting): most detailed level written, or 'off' */
  appLogLevel: z.enum(LOG_LEVELS).catch(DEFAULT_LOG_LEVEL),
  /** Ask for the master password when the app starts instead of when a saved password is first used */
  masterPasswordAtStart: z.boolean().catch(true),
  /** Lock saved passwords again after this many minutes without use; 0 = only when the app quits */
  masterPasswordAutoLock: z.number().int().min(0).max(1440).catch(0),
  /** Shared session files shown next to the personal sessions; invalid entries are left out */
  sharedSources: z
    .array(z.unknown())
    .catch([])
    .transform((list) =>
      list
        .map((x) => SharedSourceSchema.safeParse(x))
        .flatMap((r) => (r.success ? [r.data] : []))
        .slice(0, SHARED_SOURCES_MAX)
    )
})

/** Color of a session or local terminal: its own one, otherwise the default from the settings */
export function resolveColor(settings: Pick<Settings, 'sshColor' | 'sftpColor' | 'rdpColor' | 'localColor'>, target: ColorTarget, color?: SessionColor): SessionColor {
  return color ?? settings[`${target}Color`]
}

/** IDs of the profiles created from the default usernames of older versions */
const MIGRATED_CREDENTIAL_IDS = { both: 'default', ssh: 'default-ssh', rdp: 'default-rdp' } as const

/**
 * Settings files from before credential profiles have a default username per protocol (`defaultUsername`,
 * `rdpDefaultUsername`; files from before the separate RDP default only `defaultUsername` for both).
 * Each becomes a profile named after the username that is the default of its protocol.
 */
function migrateDefaultUsernames(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || 'credentials' in raw) return raw
  const { defaultUsername, rdpDefaultUsername, ...rest } = raw as Record<string, unknown>
  const clean = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 200) : '')
  const ssh = clean(defaultUsername)
  const rdp = rdpDefaultUsername === undefined ? ssh : clean(rdpDefaultUsername)
  const credentials: CredentialProfile[] = []
  let sshCredential = ''
  let rdpCredential = ''
  if (ssh && ssh === rdp) {
    credentials.push({ id: MIGRATED_CREDENTIAL_IDS.both, name: '', username: ssh, domain: '' })
    sshCredential = rdpCredential = MIGRATED_CREDENTIAL_IDS.both
  } else {
    if (ssh) {
      credentials.push({ id: MIGRATED_CREDENTIAL_IDS.ssh, name: '', username: ssh, domain: '' })
      sshCredential = MIGRATED_CREDENTIAL_IDS.ssh
    }
    if (rdp) {
      credentials.push({ id: MIGRATED_CREDENTIAL_IDS.rdp, name: '', username: rdp, domain: '' })
      rdpCredential = MIGRATED_CREDENTIAL_IDS.rdp
    }
  }
  return { ...rest, credentials, sshCredential, rdpCredential }
}

export const SettingsSchema = z.preprocess(migrateDefaultUsernames, SettingsObjectSchema)
export type Settings = z.infer<typeof SettingsSchema>
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({})

type CredentialSettings = Pick<Settings, 'credentials' | 'sshCredential' | 'rdpCredential'>

/** Profile with this ID; null for '' or unknown IDs */
export function credentialById(settings: Pick<Settings, 'credentials'>, id: string | undefined): CredentialProfile | null {
  return id ? (settings.credentials.find((c) => c.id === id) ?? null) : null
}

/** Default credential profile of a protocol; null if none is set */
export function defaultCredentialFor(settings: CredentialSettings, protocol: Protocol): CredentialProfile | null {
  if (protocol === 'rdp') return credentialById(settings, settings.rdpCredential)
  return protocol === 'ssh' ? credentialById(settings, settings.sshCredential) : null
}

/** Default username for sessions of a protocol without their own username; '' if none is set. */
export function defaultUsernameFor(settings: CredentialSettings, protocol: Protocol): string {
  return defaultCredentialFor(settings, protocol)?.username ?? ''
}

/** Name of a profile as shown in lists */
export function credentialLabel(profile: CredentialProfile): string {
  return profile.name || (profile.domain ? `${profile.domain}\\${profile.username}` : profile.username)
}

export interface ResolvedLogin {
  username: string
  /** RDP only; '' if none */
  domain: string
  /** Profile the login comes from; its saved password may be used. null: the session's own username (or none). */
  profile: CredentialProfile | null
}

/**
 * Who a session signs in as. A profile counts as a whole (username, domain, password): it applies when the session
 * selects it, or when the session has no username of its own and the protocol has a default profile. A session
 * with its own username never gets the password of a profile.
 */
export function resolveLogin(
  settings: CredentialSettings,
  config: Pick<SessionConfig, 'protocol' | 'username' | 'domain' | 'credential'>
): ResolvedLogin {
  const ownDomain = config.protocol === 'rdp' ? (config.domain?.trim() ?? '') : ''
  const selected = credentialById(settings, config.credential)
  const own = config.username.trim()
  const profile = selected ?? (own ? null : defaultCredentialFor(settings, config.protocol))
  if (!profile) return { username: own, domain: ownDomain, profile: null }
  return {
    username: profile.username,
    domain: config.protocol === 'rdp' ? ownDomain || profile.domain : '',
    profile
  }
}

export const WindowStateSchema = z.object({
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().min(400).catch(1280),
  height: z.number().min(300).catch(800),
  maximized: z.boolean().catch(false)
})

/* ------------------------------------------------------------------ */
/* SSH                                                                 */
/* ------------------------------------------------------------------ */

/** Einmalige Abweichung für „Verbinden als …“ (ändert die Session nicht). */
export const ConnectOverrideSchema = z.object({
  username: z.string().trim().max(200).optional(),
  auth: z.enum(AUTH_METHODS).optional(),
  keyPath: z.string().max(4096).optional()
})
export type ConnectOverride = z.infer<typeof ConnectOverrideSchema>

/** Fortschritt beim Verbindungsaufbau (für die Anzeige im Terminal). */
export type ConnStage = 'tcp' | 'handshake' | 'auth' | 'agentRefused' | 'keyRejected'

export interface ConnStageEvent {
  connId: string
  stage: ConnStage
  detail?: string
}

export type ConnStatus = 'idle' | 'connecting' | 'ready' | 'closed' | 'error'

export interface ConnStatusEvent {
  connId: string
  status: ConnStatus
  message?: string
}

export type PromptRequest =
  | { kind: 'username'; host: string }
  | {
      kind: 'hostKey'
      host: string
      port: number
      keyType: string
      fingerprint: string
      /** gesetzt, wenn sich der Schlüssel geändert hat */
      previousFingerprint?: string
      /** Keys that an administrator approved for this host; the presented one is refused */
      approved?: string[]
    }
  | {
      kind: 'password'
      host: string
      username: string
      canSave: boolean
      retry: boolean
      /** RDP: also ask for the two-factor token */
      token?: boolean
    }
  /** RDP: two-factor token when the password is stored */
  | { kind: 'token'; host: string; username: string }
  | {
      kind: 'passphrase'
      keyPath: string
      canSave: boolean
      retry: boolean
    }
  | {
      /** sudo-Passwort für eine Aktion */
      kind: 'sudo'
      host: string
      username: string
      canSave: boolean
      retry: boolean
    }
  | {
      kind: 'keyboardInteractive'
      host: string
      name: string
      instructions: string
      prompts: { prompt: string; echo: boolean }[]
    }
  /** Start command of a shared session that the user has not allowed yet, or that changed since */
  | { kind: 'startCommand'; host: string; command: string; changed: boolean }
  /** Command of a shared or imported session that runs on this computer and that the user has not allowed yet */
  | { kind: 'localCommand'; command: string; dir: string; shared: boolean; changed: boolean }

export type PromptResponse =
  | { ok: false }
  | { ok: true; value?: string; values?: string[]; save?: boolean; token?: string }

/* ------------------------------------------------------------------ */
/* Master password for saved passwords                                 */
/* ------------------------------------------------------------------ */

/** Minimum length of the master password */
export const MASTER_PASSWORD_MIN_LENGTH = 8

/**
 * - `setup`: no master password exists yet; `migrate` = number of sessions with passwords saved by an older version
 * - `unlock`: the saved passwords are locked; `atStart` = requested when the app starts, not because a password is needed
 * - `unreadable`: the saved passwords are bound to a keyring that is not available on this system
 */
export type MasterPasswordRequest =
  | { mode: 'setup'; migrate: number }
  | { mode: 'unlock'; retry: boolean; atStart?: boolean }
  | { mode: 'unreadable' }

/** `reset` deletes all saved passwords (forgotten master password or discarding old entries). */
export type MasterPasswordResponse = { action: 'cancel' } | { action: 'submit'; password: string } | { action: 'reset' }

export interface MasterPasswordPromptEvent {
  requestId: string
  request: MasterPasswordRequest
}

export type VaultState = 'off' | 'locked' | 'unlocked' | 'unreadable'

export interface PromptEvent {
  requestId: string
  connId: string
  request: PromptRequest
}

/* ------------------------------------------------------------------ */
/* SFTP                                                                */
/* ------------------------------------------------------------------ */

export interface RemoteEntry {
  name: string
  path: string
  isDir: boolean
  isLink: boolean
  size: number
  mtime: number
  mode: number
}

export type TransferDirection = 'upload' | 'download'
export type TransferStatus = 'waiting' | 'running' | 'paused' | 'done' | 'error' | 'cancelled'

export interface TransferEvent {
  id: string
  connId: string
  direction: TransferDirection
  name: string
  /** Folder the files are written to */
  targetDir: string
  bytes: number
  total: number
  /** Files of a folder transfer; 1 for a single file, 0 while the size is not known yet */
  filesDone: number
  filesTotal: number
  status: TransferStatus
  message?: string
}

export interface AgentStatus {
  socket: string | null
  source: 'custom' | 'env' | 'detected' | null
  /** Schlüssel im System-Agent, oder Fehlermeldung */
  identities: { type: string; comment: string; fingerprint: string }[]
  error?: string
}

export interface KeyInfo {
  type: string
  comment: string
  fingerprint: string
  encrypted: boolean
}

export const NEW_KEY_TYPES = ['ed25519', 'rsa'] as const
export type NewKeyType = (typeof NEW_KEY_TYPES)[number]

export const KeyGenerateRequestSchema = z.object({
  type: z.enum(NEW_KEY_TYPES),
  /** One line without control characters, because it becomes part of a line in authorized_keys */
  comment: z
    .string()
    .max(200)
    .regex(/^\P{Cc}*$/u),
  path: z.string().min(1).max(4096),
  /** Empty: the key file is not encrypted */
  passphrase: z.string().max(1024)
})
export type KeyGenerateRequest = z.infer<typeof KeyGenerateRequestSchema>

/** Suggestions for the dialog that generates a key */
export interface NewKeyDefaults {
  comment: string
  paths: Record<NewKeyType, string>
}

export interface PublicKeyInfo {
  /** Line for authorized_keys: type, key and comment */
  line: string
  type: string
  fingerprint: string
}

/** Alles, was IronRDP in der Oberfläche zum Verbinden braucht. */
export interface RdpPrepared {
  proxyAddress: string
  token: string
  destination: string
  username: string
  password: string
  domain: string
  /** Sign in on the logon screen of the server: connect without NLA/CredSSP, no password */
  serverLogon: boolean
  /** A two-factor token was added to the username or password */
  twoFactor: boolean
}

/** `tips`: what the user can check, for connections that failed */
export interface Failure {
  ok: false
  error: string
  tips?: string[]
}

export type Result<T = void> = { ok: true; value: T } | Failure
