import { newId } from './tree'
import { DEFAULT_SERIAL_OPTIONS, isSerialPath, type FlowControl, type Parity, type SerialOptions } from './serial'
import { DEFAULT_PORTS, SessionConfigSchema, type FolderNode, type Protocol, type SessionNode, type TreeNode } from './types'

/**
 * Parsers for session files of other programs. All formats are plain text formats that are read with
 * own code; no code of the other programs is used. The input is untrusted: unknown entries are skipped,
 * every session is validated with SessionConfigSchema, and nothing in the files is executed.
 */

export const FOREIGN_FORMATS = ['sshConfig', 'putty', 'mobaxterm', 'rdp', 'remmina'] as const
export type ForeignFormat = (typeof FOREIGN_FORMATS)[number]

export interface ForeignImport {
  tree: TreeNode[]
  /** Entries that were recognized but cannot be imported, e.g. FTP or rlogin connections */
  unsupported: number
}

/** Decodes a file with UTF-8 or UTF-16 content (registry exports and .rdp files are often UTF-16). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  // UTF-16LE without byte order mark: every second byte of ASCII text is zero
  if (bytes.length >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[2] !== 0 && bytes[3] === 0) {
    return new TextDecoder('utf-16le').decode(bytes)
  }
  const text = new TextDecoder('utf-8').decode(bytes)
  return text.replace(/^\uFEFF/, '')
}

/** Recognizes the format from the content; the file name only decides between ambiguous cases. */
export function detectFormat(text: string, fileName: string): ForeignFormat | null {
  const lower = fileName.toLowerCase()
  if (/^Windows Registry Editor|^REGEDIT4/m.test(text) && /\\SimonTatham\\PuTTY\\Sessions\\/i.test(text)) return 'putty'
  if (/^\[Bookmarks(_\d+)?\]\s*$/m.test(text)) return 'mobaxterm'
  if (/^\[remmina\]\s*$/m.test(text)) return 'remmina'
  if (/^full address:s:/im.test(text) || lower.endsWith('.rdp')) return 'rdp'
  if (/^\s*Host\s+\S/im.test(text)) return 'sshConfig'
  return null
}

export function parseForeign(format: ForeignFormat, text: string, fileName: string): ForeignImport {
  switch (format) {
    case 'sshConfig':
      return parseSshConfig(text)
    case 'putty':
      return parsePuttyReg(text)
    case 'mobaxterm':
      return parseMobaXterm(text)
    case 'rdp':
      return parseRdpFile(text, fileName)
    case 'remmina':
      return parseRemmina(text)
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

interface SessionFields {
  protocol: Protocol
  host: string
  port?: number
  username?: string
  domain?: string
  keyPath?: string
  serial?: SerialOptions
  telnetRaw?: boolean
}

function makeSession(name: string, f: SessionFields): SessionNode | null {
  const port = f.port && f.port >= 1 && f.port <= 65535 ? f.port : DEFAULT_PORTS[f.protocol]
  const parsed = SessionConfigSchema.safeParse({
    protocol: f.protocol,
    host: f.host,
    port,
    username: f.username ?? '',
    auth: f.keyPath ? 'key' : 'password',
    ...(f.keyPath ? { keyPath: f.keyPath } : {}),
    ...(f.domain ? { domain: f.domain } : {}),
    ...(f.serial ? { serial: f.serial } : {}),
    ...(f.telnetRaw ? { telnetRaw: true } : {})
  })
  // Host names with spaces or control characters cannot be valid
  if (!parsed.success || /[\s\p{Cc}]/u.test(parsed.data.host)) return null
  return { id: newId(), kind: 'session', name: name.trim() || parsed.data.host, config: parsed.data }
}

function toPort(value: string | undefined): number | undefined {
  if (!value || !/^\d{1,5}$/.test(value.trim())) return undefined
  return Number(value.trim())
}

/** Splits "host:port", "[v6]:port" or a bare host */
function splitHostPort(value: string): { host: string; port?: number } {
  const v = value.trim()
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(v)
  if (v6) return { host: v6[1]!, port: toPort(v6[2]) }
  const m = /^([^:]+):(\d+)$/.exec(v)
  if (m) return { host: m[1]!, port: toPort(m[2]) }
  return { host: v }
}

/** Splits "DOMAIN\user" into domain and username; "user@domain" stays as it is */
function splitDomainUser(value: string): { username: string; domain?: string } {
  const i = value.indexOf('\\')
  if (i > 0) return { domain: value.slice(0, i), username: value.slice(i + 1) }
  return { username: value }
}

/** Builds folders from paths like ["Production", "Web"]; sessions without a path go to the top level */
class FolderBuilder {
  readonly root: TreeNode[] = []
  private readonly folders = new Map<string, FolderNode>()

  add(path: readonly string[], node: TreeNode): void {
    this.childrenOf(path).push(node)
  }

  private childrenOf(path: readonly string[]): TreeNode[] {
    let children = this.root
    let key = ''
    for (const raw of path) {
      const name = raw.trim()
      if (!name) continue
      key += `\u0000${name}`
      let folder = this.folders.get(key)
      if (!folder) {
        folder = { id: newId(), kind: 'folder', name, children: [] }
        this.folders.set(key, folder)
        children.push(folder)
      }
      children = folder.children
    }
    return children
  }
}

/* ------------------------------------------------------------------ */
/* OpenSSH client configuration (~/.ssh/config)                        */
/* ------------------------------------------------------------------ */

/**
 * Imports every "Host" alias without wildcards. Options are read from the block of the alias and from
 * blocks with patterns that match it (first value wins, as in OpenSSH). Include and Match are not evaluated.
 */
export function parseSshConfig(text: string): ForeignImport {
  interface Block {
    patterns: string[]
    options: Map<string, string>
  }
  const blocks: Block[] = []
  let current: Block | null = { patterns: ['*'], options: new Map() } // options before the first Host apply to all
  blocks.push(current)
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(\S+?)\s*(?:=\s*|\s+)(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]!.toLowerCase()
    const value = m[2]!.trim().replace(/^"(.*)"$/, '$1')
    if (key === 'host') {
      current = { patterns: value.split(/\s+/).filter(Boolean), options: new Map() }
      blocks.push(current)
    } else if (key === 'match') {
      current = null // conditions of Match blocks cannot be evaluated here
    } else if (current && !current.options.has(key)) {
      current.options.set(key, value)
    }
  }

  const matches = (pattern: string, alias: string): boolean => {
    const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i')
    return re.test(alias)
  }
  const blockMatches = (b: Block, alias: string): boolean => {
    const negated = b.patterns.filter((p) => p.startsWith('!'))
    if (negated.some((p) => matches(p.slice(1), alias))) return false
    return b.patterns.some((p) => !p.startsWith('!') && matches(p, alias))
  }

  const tree: TreeNode[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    for (const alias of block.patterns) {
      if (/[*?!]/.test(alias) || seen.has(alias.toLowerCase())) continue
      seen.add(alias.toLowerCase())
      const opt = (key: string): string | undefined => {
        for (const b of blocks) if (blockMatches(b, alias) && b.options.has(key)) return b.options.get(key)
        return undefined
      }
      const host = (opt('hostname') ?? alias).replace(/%h/g, alias)
      const identity = opt('identityfile')
      const session = makeSession(alias, {
        protocol: 'ssh',
        host,
        port: toPort(opt('port')),
        username: opt('user'),
        // A missing IdentityFile means the agent and the default keys, as in OpenSSH
        keyPath: identity && identity.toLowerCase() !== 'none' ? identity : undefined
      })
      if (session) {
        if (!identity) session.config = { ...session.config, auth: 'agent' }
        tree.push(session)
      }
    }
  }
  return { tree, unsupported: 0 }
}

/* ------------------------------------------------------------------ */
/* PuTTY registry export (.reg)                                        */
/* ------------------------------------------------------------------ */

/** PuTTY stores session names URL-encoded (%20 for a space) */
function puttyName(encoded: string): string {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded // invalid escapes: show the name as it is
  }
}

/** Unescapes a string value of a .reg file (\\ and \") */
function regString(value: string): string {
  return value.replace(/\\(["\\])/g, '$1')
}

const PUTTY_PARITY: Record<string, Parity> = { '0': 'none', '1': 'odd', '2': 'even', '3': 'mark', '4': 'space' }
/** 3 stands for DSR/DTR, which is not supported */
const PUTTY_FLOW: Record<string, FlowControl> = { '1': 'xonxoff', '2': 'rtscts' }

function puttySerial(name: string, values: Map<string, string>): SessionNode | null {
  const line = (values.get('SerialLine') ?? '').trim().replace(/^\\\\\.\\/, '')
  if (!isSerialPath(line)) return null
  const number = (key: string, fallback: number): number => Number(values.get(key) ?? fallback)
  return makeSession(name, {
    protocol: 'serial',
    host: line,
    serial: {
      ...DEFAULT_SERIAL_OPTIONS,
      baudRate: number('SerialSpeed', 9600),
      dataBits: number('SerialDataBits', 8) as SerialOptions['dataBits'],
      // Stored in half bits
      stopBits: (number('SerialStopHalfbits', 2) / 2) as SerialOptions['stopBits'],
      parity: PUTTY_PARITY[values.get('SerialParity') ?? '0'] ?? 'none',
      flowControl: PUTTY_FLOW[values.get('SerialFlowControl') ?? '0'] ?? 'none'
    }
  })
}

export function parsePuttyReg(text: string): ForeignImport {
  const sessions = new Map<string, Map<string, string>>()
  let current: Map<string, string> | null = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    const section = /^\[(.+)\]$/.exec(line)
    if (section) {
      const m = /\\SimonTatham\\PuTTY\\Sessions\\([^\\]+)$/i.exec(section[1]!)
      current = m ? new Map() : null
      if (m && current) sessions.set(puttyName(m[1]!), current)
      continue
    }
    if (!current) continue
    const str = /^"([^"]+)"="(.*)"$/.exec(line)
    if (str) {
      current.set(str[1]!, regString(str[2]!))
      continue
    }
    const dword = /^"([^"]+)"=dword:([0-9a-f]{1,8})$/i.exec(line)
    if (dword) current.set(dword[1]!, String(parseInt(dword[2]!, 16)))
  }

  const tree: TreeNode[] = []
  let unsupported = 0
  for (const [name, values] of sessions) {
    const protocol = (values.get('Protocol') ?? 'ssh').toLowerCase()
    if (protocol === 'serial' && name !== 'Default Settings') {
      const session = puttySerial(name, values)
      if (session) tree.push(session)
      else unsupported++
      continue
    }
    const host = values.get('HostName')?.trim() ?? ''
    // "Default Settings" and sessions without a host are templates
    if (!host) continue
    if (protocol === 'telnet' || protocol === 'raw') {
      const session = makeSession(name, { protocol: 'telnet', host, port: toPort(values.get('PortNumber')), telnetRaw: protocol === 'raw' })
      if (session) tree.push(session)
      else unsupported++
      continue
    }
    if (protocol !== 'ssh') {
      unsupported++
      continue
    }
    // PuTTY allows user@host in the host name field
    const at = host.lastIndexOf('@')
    const session = makeSession(name, {
      protocol: 'ssh',
      host: at > 0 ? host.slice(at + 1) : host,
      port: toPort(values.get('PortNumber')),
      username: values.get('UserName') || (at > 0 ? host.slice(0, at) : ''),
      keyPath: values.get('PublicKeyFile')?.trim() || undefined
    })
    if (session) tree.push(session)
    else unsupported++
  }
  return { tree, unsupported }
}

/* ------------------------------------------------------------------ */
/* MobaXterm session export (.mxtsessions)                             */
/* ------------------------------------------------------------------ */

/** Session types in MobaXterm bookmarks that LinTerm can open (0 SSH, 4 RDP, 5 VNC, 7 SFTP) */
const MOBA_TYPES: Record<string, Protocol> = { '0': 'ssh', '4': 'rdp', '5': 'vnc', '7': 'sftp' }

/**
 * Bookmark sections ([Bookmarks], [Bookmarks_1] …) contain "SubRep" (folder path with backslashes) and
 * one line per session: name=#icon#type%host%port%user%…
 */
export function parseMobaXterm(text: string): ForeignImport {
  const folders = new FolderBuilder()
  let unsupported = 0
  let path: string[] = []
  let inBookmarks = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    const section = /^\[(.+)\]$/.exec(line)
    if (section) {
      inBookmarks = /^Bookmarks(_\d+)?$/i.test(section[1]!)
      path = []
      continue
    }
    if (!inBookmarks || !line) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const value = line.slice(eq + 1)
    if (key === 'SubRep') {
      path = value.split('\\').filter((p) => p.trim())
      continue
    }
    if (key === 'ImgNum') continue
    const m = /^#\d+#(\d+)%([^%]*)%([^%]*)%([^%]*)/.exec(value)
    if (!m) continue
    const protocol = MOBA_TYPES[m[1]!]
    if (!protocol) {
      unsupported++
      continue
    }
    // VNC sessions have another value in this place
    const user = protocol === 'vnc' ? {} : protocol === 'rdp' ? splitDomainUser(m[4]!.trim()) : { username: m[4]!.trim() }
    const session = makeSession(key, { protocol, host: m[2]!.trim(), port: toPort(m[3]), ...user })
    if (session) folders.add(path, session)
    else unsupported++
  }
  return { tree: folders.root, unsupported }
}

/* ------------------------------------------------------------------ */
/* Remote Desktop connection file (.rdp)                               */
/* ------------------------------------------------------------------ */

export function parseRdpFile(text: string, fileName: string): ForeignImport {
  const values = new Map<string, string>()
  for (const rawLine of text.split(/\r?\n/)) {
    const m = /^([^:]+):[sib]:(.*)$/.exec(rawLine.trim())
    if (m) values.set(m[1]!.trim().toLowerCase(), m[2]!.trim())
  }
  const address = values.get('full address') ?? ''
  if (!address) return { tree: [], unsupported: 1 }
  const { host, port } = splitHostPort(address)
  const explicitPort = toPort(values.get('server port'))
  const user = splitDomainUser(values.get('username') ?? '')
  const domain = values.get('domain') || user.domain
  const name = fileName.replace(/\.rdp$/i, '')
  const session = makeSession(name, { protocol: 'rdp', host, port: port ?? explicitPort, username: user.username, domain })
  return session ? { tree: [session], unsupported: 0 } : { tree: [], unsupported: 1 }
}

/* ------------------------------------------------------------------ */
/* Remmina connection profile (.remmina)                               */
/* ------------------------------------------------------------------ */

export function parseRemmina(text: string): ForeignImport {
  const values = new Map<string, string>()
  let inSection = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    const section = /^\[(.+)\]$/.exec(line)
    if (section) {
      inSection = section[1]!.toLowerCase() === 'remmina'
      continue
    }
    const eq = line.indexOf('=')
    if (inSection && eq > 0) values.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim())
  }
  const protocol = (values.get('protocol') ?? '').toUpperCase()
  const kind: Protocol | null = protocol === 'SSH' ? 'ssh' : protocol === 'SFTP' ? 'sftp' : protocol === 'RDP' ? 'rdp' : protocol === 'VNC' ? 'vnc' : null
  if (!kind) return { tree: [], unsupported: 1 }
  // SSH profiles keep the server in "ssh_server" in older versions
  const { host, port } = splitHostPort(values.get('server') || values.get('ssh_server') || '')
  // ssh_auth: 0 password, 1 identity file, 2 agent, 3 automatic public key
  const sshAuth = values.get('ssh_auth')
  const isSsh = kind === 'ssh' || kind === 'sftp'
  const keyPath = isSsh && sshAuth === '1' ? values.get('ssh_privatekey') || undefined : undefined
  const session = makeSession(values.get('name') ?? '', {
    protocol: kind,
    host,
    port,
    username: values.get('username') || values.get('ssh_username') || '',
    domain: kind === 'rdp' ? values.get('domain') || undefined : undefined,
    keyPath
  })
  if (!session) return { tree: [], unsupported: 1 }
  if (isSsh && !keyPath && (sshAuth === '2' || sshAuth === '3')) session.config = { ...session.config, auth: 'agent' }
  const folders = new FolderBuilder()
  folders.add((values.get('group') ?? '').split('/'), session)
  return { tree: folders.root, unsupported: 0 }
}
