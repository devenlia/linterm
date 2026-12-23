import type { RemoteEntry, TransferDirection } from './types'

/** Pure logic of the file tabs: conflicts, permissions, sorting and folder comparison */

/* ------------------------------------------------------------------ */
/* Files on this computer                                              */
/* ------------------------------------------------------------------ */

/** A folder on this computer. Paths are built by the main process, which knows the rules of the system. */
export interface LocalListing {
  path: string
  /** null at the top (root folder or drive) */
  parent: string | null
  /** Path split into its parts, from the root on */
  crumbs: { name: string; path: string }[]
  /** Drives on Windows, otherwise empty */
  drives: string[]
  entries: RemoteEntry[]
}

/* ------------------------------------------------------------------ */
/* Conflicts                                                           */
/* ------------------------------------------------------------------ */

export const CONFLICT_DECISIONS = ['overwrite', 'skip', 'rename'] as const
export type ConflictDecision = (typeof CONFLICT_DECISIONS)[number]

export interface ConflictSide {
  isDir: boolean
  size: number
  mtime: number
}
/** An item that already exists in the target folder */
export interface TransferConflict {
  name: string
  source: ConflictSide
  target: ConflictSide
}

export interface TransferOptions {
  /** Decision per name for items that already exist; for a folder, "overwrite" merges the contents */
  decisions?: Record<string, ConflictDecision>
  /** Keep the modification time of the files */
  keepTimes?: boolean
}

/** "report.txt" → "report (2).txt"; folders and names such as ".bashrc" get the number at the end */
export function numberedName(name: string, n: number, isDir = false): string {
  const dot = isDir ? -1 : name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`
}

/* ------------------------------------------------------------------ */
/* Permissions                                                         */
/* ------------------------------------------------------------------ */

/** 0o755 → "rwxr-xr-x" (with s/S and t/T for the special bits, as shown by ls) */
export function modeString(mode: number): string {
  const bits = [...'rwxrwxrwx'].map((c, i) => (mode & (0o400 >> i) ? c : '-'))
  const special = (bit: number, i: number, set: string): void => {
    if (mode & bit) bits[i] = bits[i] === 'x' ? set : set.toUpperCase()
  }
  special(0o4000, 2, 's')
  special(0o2000, 5, 's')
  special(0o1000, 8, 't')
  return bits.join('')
}

/** Octal input such as "644" or "2755"; null if invalid */
export function parseMode(text: string): number | null {
  return /^[0-7]{3,4}$/.test(text.trim()) ? parseInt(text.trim(), 8) : null
}

/** Permissions for a folder when `mode` is applied to its contents: whoever may read it may also open it */
export function folderMode(mode: number): number {
  return mode | ((mode & 0o444) >> 2)
}

/* ------------------------------------------------------------------ */
/* Sorting                                                             */
/* ------------------------------------------------------------------ */

export type FileSortKey = 'name' | 'size' | 'mtime' | 'mode'
export interface FileSort {
  key: FileSortKey
  desc: boolean
}

/** Folders first; equal values are sorted by name */
export function sortFiles(entries: readonly RemoteEntry[], sort: FileSort): RemoteEntry[] {
  const byName = (a: RemoteEntry, b: RemoteEntry): number => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  const sign = sort.desc ? -1 : 1
  return [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    const by = sort.key === 'name' ? byName(a, b) : sort.key === 'mode' ? (a.mode & 0o7777) - (b.mode & 0o7777) : a[sort.key] - b[sort.key]
    return by !== 0 ? by * sign : byName(a, b)
  })
}

/* ------------------------------------------------------------------ */
/* Comparing folders                                                   */
/* ------------------------------------------------------------------ */

export interface FileInfo {
  size: number
  mtime: number
}
/** Files by their path relative to the compared folder, always with "/" */
export type FileTree = ReadonlyMap<string, FileInfo>

export interface FileDiff {
  path: string
  local: FileInfo | null
  remote: FileInfo | null
}

export interface CompareResult {
  diffs: FileDiff[]
  /** Files that are the same on both sides */
  equal: number
  /** Symbolic links and names that cannot be stored on this computer */
  skipped: number
}

export const SYNC_MODES = ['upload', 'download', 'both'] as const
export type SyncMode = (typeof SYNC_MODES)[number]
export const SYNC_ACTIONS = ['upload', 'download', 'deleteLocal', 'deleteRemote'] as const
export type SyncAction = (typeof SYNC_ACTIONS)[number]
export interface SyncItem {
  path: string
  action: SyncAction
}

/** SFTP and some file systems store times in full (or two) seconds */
const TIME_TOLERANCE_MS = 2000

export function compareFiles(local: FileTree, remote: FileTree): Omit<CompareResult, 'skipped'> {
  const diffs: FileDiff[] = []
  let equal = 0
  for (const [path, l] of local) {
    const r = remote.get(path) ?? null
    if (r && r.size === l.size && Math.abs(r.mtime - l.mtime) <= TIME_TOLERANCE_MS) equal++
    else diffs.push({ path, local: l, remote: r })
  }
  for (const [path, r] of remote) if (!local.has(path)) diffs.push({ path, local: null, remote: r })
  diffs.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }))
  return { diffs, equal }
}

/**
 * What to do with a difference. `upload` makes the server like this computer, `download` the other way round,
 * `both` copies the newer file. Files that exist only on the target are deleted only with `deleteExtra`.
 * null: nothing to do.
 */
export function syncAction(diff: FileDiff, mode: SyncMode, deleteExtra: boolean): SyncAction | null {
  const { local, remote } = diff
  if (mode === 'both') {
    if (!remote) return 'upload'
    if (!local) return 'download'
    // Same time but different size: it is not clear which one is right
    if (Math.abs(local.mtime - remote.mtime) <= TIME_TOLERANCE_MS) return null
    return local.mtime > remote.mtime ? 'upload' : 'download'
  }
  if (mode === 'upload') return local ? 'upload' : deleteExtra ? 'deleteRemote' : null
  return remote ? 'download' : deleteExtra ? 'deleteLocal' : null
}

/** The target file is newer than the one that replaces it */
export function replacesNewer(diff: FileDiff, action: SyncAction): boolean {
  if (!diff.local || !diff.remote) return false
  const age = diff.remote.mtime - diff.local.mtime
  return action === 'upload' ? age > TIME_TOLERANCE_MS : action === 'download' ? age < -TIME_TOLERANCE_MS : false
}

/* ------------------------------------------------------------------ */
/* Speed of a transfer                                                 */
/* ------------------------------------------------------------------ */

export interface SpeedSample {
  at: number
  bytes: number
}
const SPEED_WINDOW_MS = 4000

export function addSample(samples: readonly SpeedSample[], sample: SpeedSample): SpeedSample[] {
  return [...samples.filter((s) => sample.at - s.at <= SPEED_WINDOW_MS && s.bytes <= sample.bytes), sample]
}

/** Bytes per second over the last seconds; null while there are too few values */
export function speedOf(samples: readonly SpeedSample[]): number | null {
  const first = samples[0]
  const last = samples.at(-1)
  if (!first || !last || last.at - first.at < 500) return null
  return ((last.bytes - first.bytes) * 1000) / (last.at - first.at)
}

/** What a file tab reports about files opened in a local program */
export interface LocalEditEvent {
  connId: string
  path: string
  state: 'uploaded' | 'error'
  message?: string
}

export type { TransferDirection }
