import { z } from 'zod'
import { allSessions, findNode, newId } from './tree'
import { isNetworkPath, loginProtocol, TreeNodeSchema, type SessionConfig, type TreeNode } from './types'

/**
 * Export and import of sessions as a JSON file.
 *
 * The file contains only the session tree: no passwords, passphrases or other secrets (they are stored
 * separately by session ID and never leave the main process). Imported files are untrusted: they are
 * size-limited, checked for depth and node count before validation, and get new IDs.
 */

export const EXPORT_FORMAT = 'linterm-sessions'
export const EXPORT_VERSION = 1
/** Largest file that is read for an import */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024
export const IMPORT_MAX_NODES = 20_000
export const IMPORT_MAX_DEPTH = 32
export const NAME_MAX = 200

export const SessionExportFileSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  /** Files of newer versions are refused, so that no data is silently dropped */
  version: z.number().int().min(1).max(EXPORT_VERSION),
  exportedAt: z.string().max(100).optional(),
  tree: z.array(TreeNodeSchema)
})
export type SessionExportFile = z.infer<typeof SessionExportFileSchema>

/** Usernames from the settings that are not written to an export */
export type DefaultUsernames = Partial<Record<'ssh' | 'rdp', string>>

function defaultUsername(protocol: SessionConfig['protocol'], defaults: DefaultUsernames): string | undefined {
  const login = loginProtocol(protocol)
  return login ? defaults[login]?.trim() : undefined
}

/** Imported key paths that point to another computer are dropped (see isNetworkPath) */
function withoutNetworkKey(config: SessionConfig): SessionConfig {
  if (config.keyPath === undefined || !isNetworkPath(config.keyPath)) return config
  const rest = { ...config }
  delete rest.keyPath
  return rest
}

/** Session settings without the reference to a credential profile: profiles exist only in the settings of one user */
export function withoutCredential(config: SessionConfig): SessionConfig {
  if (config.credential === undefined) return config
  const rest = { ...config }
  delete rest.credential
  return rest
}

/**
 * Removes usernames that equal the default username of the protocol, so that the sessions use the
 * default username of whoever imports them and the exporting user's name is not passed on.
 * References to credential profiles are removed too; those sessions use the default credentials of the importer.
 */
export function stripDefaultUsernames(nodes: readonly TreeNode[], defaults: DefaultUsernames): TreeNode[] {
  return nodes.map((n) => {
    if (n.kind === 'folder') return { ...n, children: stripDefaultUsernames(n.children, defaults) }
    const config = withoutCredential(n.config)
    const def = defaultUsername(config.protocol, defaults)
    if (!def || config.username.trim() !== def) return config === n.config ? n : { ...n, config }
    return { ...n, config: { ...config, username: '' } }
  })
}

/**
 * Builds the export file for the whole tree (folderId null) or for one folder. Returns null if the folder does not exist.
 * Secrets are never part of the tree; usernames equal to the default username are removed.
 */
export function buildExport(
  tree: readonly TreeNode[],
  folderId: string | null,
  defaults: DefaultUsernames = {},
  now: Date = new Date()
): SessionExportFile | null {
  let nodes: TreeNode[]
  if (folderId === null) nodes = [...tree]
  else {
    const folder = findNode(tree, folderId)
    if (!folder || folder.kind !== 'folder') return null
    nodes = [folder]
  }
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), tree: stripDefaultUsernames(nodes, defaults) }
}

export function serializeExport(file: SessionExportFile): string {
  return `${JSON.stringify(file, null, 2)}\n`
}

export type ParseError = 'invalidJson' | 'notAnExport' | 'newerVersion' | 'tooLarge' | 'invalidContent'

/** Counts nodes and depth of raw JSON before validation, so that a hostile file cannot exhaust the stack. */
function checkShape(raw: unknown): boolean {
  let count = 0
  const walk = (nodes: unknown, depth: number): boolean => {
    if (!Array.isArray(nodes)) return true // the schema reports the error
    if (depth > IMPORT_MAX_DEPTH) return false
    for (const n of nodes) {
      if (++count > IMPORT_MAX_NODES) return false
      if (n && typeof n === 'object' && 'children' in n && !walk((n as { children: unknown }).children, depth + 1)) return false
    }
    return true
  }
  return walk(raw, 1)
}

/** Parses the content of an export file. The result still has the IDs from the file; see prepareImport. */
export function parseExport(text: string): { ok: true; tree: TreeNode[] } | { ok: false; error: ParseError } {
  if (text.length > IMPORT_MAX_BYTES) return { ok: false, error: 'tooLarge' }
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { ok: false, error: 'invalidJson' }
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== EXPORT_FORMAT) {
    return { ok: false, error: 'notAnExport' }
  }
  const version = (raw as { version?: unknown }).version
  if (typeof version === 'number' && version > EXPORT_VERSION) return { ok: false, error: 'newerVersion' }
  if (!checkShape((raw as { tree?: unknown }).tree)) return { ok: false, error: 'tooLarge' }
  const parsed = SessionExportFileSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'invalidContent' }
  return { ok: true, tree: parsed.data.tree }
}

/**
 * Identifies the same target: protocol, host (case-insensitive), port and username. An empty username
 * stands for the default username of the protocol.
 */
export function sessionKey(c: Pick<SessionConfig, 'protocol' | 'host' | 'port' | 'username' | 'command' | 'startDir'>, defaults: DefaultUsernames = {}): string {
  const username = c.username.trim() || defaultUsername(c.protocol, defaults) || ''
  // Commands are no hosts: the same program with other arguments is another session
  const target = c.protocol === 'command' ? JSON.stringify([c.command?.trim() ?? '', c.startDir?.trim() ?? '']) : c.host.trim().toLowerCase()
  return [c.protocol, target, c.port, username].join('\u0000')
}

function importedConfig(c: SessionConfig): SessionConfig {
  const config = withoutNetworkKey(withoutCredential(c))
  // Someone else may have written the command, which runs on this computer: it is shown before it runs for the first time
  return config.protocol === 'command' ? { ...config, commandImported: true } : config
}

/** Marks the commands of sessions that come from a file other people can change (see commandImported) */
export function withImportedCommands(node: TreeNode): TreeNode {
  if (node.kind === 'folder') return { ...node, children: node.children.map(withImportedCommands) }
  return node.config.protocol === 'command' ? { ...node, config: { ...node.config, commandImported: true } } : node
}

export interface ImportOptions {
  /** Sessions whose target already exists in the existing tree (or earlier in the file) are left out */
  skipExisting: boolean
  /** Default usernames of the importing user, used to recognize existing sessions */
  defaultUsernames?: DefaultUsernames
  /** Name for folders without a name in the file */
  folderFallbackName?: string
}

export interface ImportResult {
  nodes: TreeNode[]
  sessions: number
  folders: number
  skipped: number
  /** Imported sessions that run a command after connecting; shown to the user before connecting */
  withStartCommand: number
}

function cleanName(name: string, fallback: string): string {
  const trimmed = name.replace(/\p{Cc}/gu, ' ').trim().slice(0, NAME_MAX)
  return trimmed || fallback
}

/**
 * Prepares parsed nodes for insertion: new IDs for every node, cleaned names, optional skipping of
 * sessions that already exist. Folders that end up empty because all their sessions were skipped are left out.
 */
export function prepareImport(nodes: readonly TreeNode[], existing: readonly TreeNode[], options: ImportOptions): ImportResult {
  const defaults = options.defaultUsernames ?? {}
  const known = new Set(allSessions(existing).map((s) => sessionKey(s.config, defaults)))
  const result: ImportResult = { nodes: [], sessions: 0, folders: 0, skipped: 0, withStartCommand: 0 }

  const convert = (list: readonly TreeNode[]): TreeNode[] => {
    const out: TreeNode[] = []
    for (const node of list) {
      if (node.kind === 'session') {
        const key = sessionKey(node.config, defaults)
        if (options.skipExisting && known.has(key)) {
          result.skipped++
          continue
        }
        known.add(key)
        result.sessions++
        if (node.config.protocol !== 'command' && node.config.startCommand?.trim()) result.withStartCommand++
        out.push({ id: newId(), kind: 'session', name: cleanName(node.name, node.config.host), config: importedConfig(node.config) })
      } else {
        const sessionsBefore = result.sessions
        const children = convert(node.children)
        // Keep folders that were empty in the file; drop folders emptied by skipping
        if (children.length === 0 && result.sessions === sessionsBefore && node.children.length > 0) continue
        result.folders++
        out.push({ id: newId(), kind: 'folder', name: cleanName(node.name, options.folderFallbackName ?? 'Folder'), children })
      }
    }
    return out
  }

  result.nodes = convert(nodes)
  return result
}

/** Suggested file name for an export, e.g. "linterm-sessions-2026-12-07.json" or "Production.linterm-sessions.json" */
export function exportFileName(folderName: string | null, now: Date = new Date()): string {
  if (folderName === null) return `linterm-sessions-${now.toISOString().slice(0, 10)}.json`
  // Characters that are invalid in file names on Windows, macOS or Linux
  const safe = folderName.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 100)
  return `${safe || 'sessions'}.linterm-sessions.json`
}
