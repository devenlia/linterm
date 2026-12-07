import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { t } from '@shared/i18n'
import { IMPORT_MAX_BYTES, parseExport, serializeExport, EXPORT_FORMAT, EXPORT_VERSION } from '@shared/sessionTransfer'
import {
  applySharedOp,
  prefixTree,
  type SharedOp,
  type SharedSource,
  type SharedSourceView,
  type SharedStatus
} from '@shared/sharedSessions'
import type { TreeNode } from '@shared/types'

/** How often the files are checked for changes by others */
export const SHARED_POLL_MS = 30_000
/** Quick retry after a file could not be parsed, e.g. because someone was writing it at that moment */
const RETRY_MS = 2_000

interface SourceState {
  source: SharedSource
  status: SharedStatus
  writable: boolean
  error?: string
  /** Tree without prefixes */
  tree: TreeNode[]
  /** Last seen modification time and size; a change triggers a reload */
  mtimeMs: number
  size: number
  hash: string
}

export type SharedOpResult = { ok: true } | { ok: false; error: string; conflict?: boolean }

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Checks whether the current user may write the file, by opening it for writing without changing it.
 * This also covers ACLs and share permissions on Windows, which fs.access does not evaluate.
 */
export async function canWrite(path: string): Promise<boolean> {
  try {
    const handle = await fs.open(path, 'r+')
    await handle.close()
    return true
  } catch {
    return false // not writable (or not reachable); either way no editing is offered
  }
}

/**
 * Writes the file in place instead of replacing it with a renamed temporary file: a rename would give the
 * file the owner and default permissions of the writer and could remove write access that an
 * administrator granted to others. Readers that see a partly written file keep their last copy and retry.
 */
async function writeInPlace(path: string, text: string): Promise<void> {
  const handle = await fs.open(path, 'r+')
  try {
    const data = Buffer.from(text, 'utf8')
    await handle.write(data, 0, data.length, 0)
    await handle.truncate(data.length)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Copy of the previous version next to the file, e.g. team.json.bak */
export function backupPath(path: string): string {
  return `${path}.bak`
}

/**
 * Keeps the previous, valid content next to the file before it is overwritten, so a write that is
 * interrupted (crash, lost network connection) can be recovered. Needs write permission on the folder;
 * without it the file is still written, only without the copy.
 */
async function writeBackup(path: string, text: string): Promise<void> {
  try {
    await fs.writeFile(backupPath(path), text, 'utf8')
  } catch {
    // No permission in the folder or similar: the change itself does not depend on the copy
  }
}

export function serializeShared(tree: readonly TreeNode[], now: Date = new Date()): string {
  return serializeExport({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), tree: [...tree] })
}

/** Keeps the shared session files: reading, offline copies, change detection and writing single operations. */
export class SharedSessions {
  private states = new Map<string, SourceState>()
  private timer: NodeJS.Timeout | null = null
  private retry: NodeJS.Timeout | null = null
  /** Operations and reloads of one source run one after another */
  private chains = new Map<string, Promise<unknown>>()

  constructor(
    private readonly cacheDir: string,
    private readonly onChange: (views: SharedSourceView[]) => void,
    private readonly pollMs = SHARED_POLL_MS
  ) {}

  views(): SharedSourceView[] {
    return [...this.states.values()].map((s) => ({
      id: s.source.id,
      name: s.source.name || basename(s.source.path).replace(/(\.linterm-sessions)?\.json$/i, '') || s.source.path,
      path: s.source.path,
      status: s.status,
      writable: s.status === 'ok' && s.writable,
      ...(s.error ? { error: s.error } : {}),
      tree: prefixTree(s.source.id, s.tree)
    }))
  }

  /** Session with this prefixed-free ID in a source (for connecting) */
  findTree(sourceId: string): TreeNode[] | undefined {
    return this.states.get(sourceId)?.tree
  }

  /** Sets the configured sources; new or changed ones are loaded, removed ones are dropped. */
  async setSources(sources: readonly SharedSource[]): Promise<void> {
    const next = new Map<string, SourceState>()
    const toLoad: string[] = []
    for (const source of sources) {
      const prev = this.states.get(source.id)
      if (prev && prev.source.path === source.path) {
        next.set(source.id, { ...prev, source })
      } else {
        next.set(source.id, { source, status: 'offline', writable: false, tree: [], mtimeMs: 0, size: -1, hash: '' })
        toLoad.push(source.id)
      }
    }
    this.states = next
    for (const id of [...this.chains.keys()]) if (!next.has(id)) this.chains.delete(id)
    this.onChange(this.views())
    await Promise.all(toLoad.map((id) => this.queue(id, () => this.load(id, true))))
    this.schedule()
  }

  /** Checks all files for changes now (e.g. when the window gets the focus) */
  async refresh(): Promise<void> {
    await Promise.all([...this.states.keys()].map((id) => this.queue(id, () => this.load(id, false))))
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.retry) clearTimeout(this.retry)
    this.timer = null
    this.retry = null
  }

  /** Creates a new, empty shared file; an existing file is not overwritten. */
  static async create(path: string): Promise<void> {
    await fs.writeFile(path, serializeShared([]), { encoding: 'utf8', flag: 'wx' })
  }

  async apply(sourceId: string, op: SharedOp): Promise<SharedOpResult> {
    if (!this.states.has(sourceId)) return { ok: false, error: t('The shared session file is no longer configured.') }
    return this.queue(sourceId, async () => {
      const state = this.states.get(sourceId)
      if (!state) return { ok: false, error: t('The shared session file is no longer configured.') }
      const path = state.source.path
      let text: string
      try {
        text = await fs.readFile(path, 'utf8')
      } catch (err) {
        await this.load(sourceId, true)
        return { ok: false, error: t('The shared session file could not be read: {msg}', { msg: messageOf(err) }) }
      }
      const parsed = parseExport(text)
      if (!parsed.ok) {
        await this.load(sourceId, true)
        return { ok: false, error: t('The shared session file contains invalid data. The change was not saved.') }
      }
      if (!(await canWrite(path))) {
        await this.load(sourceId, true)
        return { ok: false, error: t('You do not have permission to change this shared session file.') }
      }
      const result = applySharedOp(parsed.tree, op)
      if (!result.ok) {
        await this.load(sourceId, true)
        return {
          ok: false,
          conflict: true,
          error: t('The shared sessions were changed by someone else in the meantime. The current state has been loaded. Repeat the change if it is still needed.')
        }
      }
      const out = serializeShared(result.tree)
      await writeBackup(path, text)
      let written: boolean
      try {
        await writeInPlace(path, out)
        // Read back: an interrupted or truncated write must not leave a broken file for everyone
        written = parseExport(await fs.readFile(path, 'utf8')).ok
      } catch {
        written = false
      }
      if (!written) {
        try {
          await writeInPlace(path, text)
        } catch {
          // Restoring failed as well; the copy next to the file (.bak) and the offline copies remain
        }
        await this.load(sourceId, true)
        return { ok: false, error: t('The shared session file could not be saved. The previous version was restored.') }
      }
      const st = await fs.stat(path).catch(() => null)
      Object.assign(state, {
        status: 'ok',
        writable: true,
        error: undefined,
        tree: result.tree,
        hash: hashOf(out),
        mtimeMs: st?.mtimeMs ?? 0,
        size: st?.size ?? -1
      } satisfies Partial<SourceState>)
      await this.writeCache(sourceId, out)
      this.onChange(this.views())
      return { ok: true }
    })
  }

  /* ---------------- internals ---------------- */

  private queue<T>(sourceId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(sourceId) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    this.chains.set(
      sourceId,
      next.catch(() => undefined) // errors are reported by the caller; the chain must go on
    )
    return next
  }

  private schedule(): void {
    if (this.timer || this.states.size === 0 || this.pollMs <= 0) return
    this.timer = setInterval(() => void this.refresh(), this.pollMs)
    this.timer.unref?.()
  }

  private scheduleRetry(): void {
    if (this.retry) return
    this.retry = setTimeout(() => {
      this.retry = null
      void this.refresh()
    }, RETRY_MS)
    this.retry.unref?.()
  }

  private cachePath(sourceId: string): string {
    return join(this.cacheDir, `${sourceId}.json`)
  }

  private async writeCache(sourceId: string, text: string): Promise<void> {
    try {
      await fs.mkdir(this.cacheDir, { recursive: true })
      const tmp = `${this.cachePath(sourceId)}.tmp`
      await fs.writeFile(tmp, text, 'utf8')
      await fs.rename(tmp, this.cachePath(sourceId))
    } catch {
      // The offline copy is a convenience; the shared file itself is unaffected
    }
  }

  private async readCache(sourceId: string): Promise<TreeNode[] | null> {
    try {
      const parsed = parseExport(await fs.readFile(this.cachePath(sourceId), 'utf8'))
      return parsed.ok ? parsed.tree : null
    } catch {
      return null // no offline copy yet
    }
  }

  private async readBackup(path: string): Promise<TreeNode[] | null> {
    try {
      const parsed = parseExport(await fs.readFile(backupPath(path), 'utf8'))
      return parsed.ok ? parsed.tree : null
    } catch {
      return null // no copy next to the file
    }
  }

  /** Reads the file if it changed (or always with force) and updates the state. */
  private async load(sourceId: string, force: boolean): Promise<void> {
    const state = this.states.get(sourceId)
    if (!state) return
    const path = state.source.path
    const before = JSON.stringify([state.status, state.writable, state.error, state.hash])
    try {
      const st = await fs.stat(path)
      if (!st.isFile()) throw new Error(t('The path is not a file.'))
      if (st.size > IMPORT_MAX_BYTES) throw new Error(t('The file is too large.'))
      const writable = await canWrite(path)
      if (!force && state.status === 'ok' && st.mtimeMs === state.mtimeMs && st.size === state.size) {
        if (writable !== state.writable) {
          state.writable = writable
          this.onChange(this.views())
        }
        return
      }
      const text = await fs.readFile(path, 'utf8')
      const parsed = parseExport(text)
      if (!parsed.ok) {
        // Possibly being written right now: keep the last state and try again shortly
        if (state.tree.length === 0) state.tree = (await this.readCache(sourceId)) ?? (await this.readBackup(path)) ?? []
        state.status = 'invalid'
        state.writable = false
        state.error = t('The file is not a valid LinTerm session file.')
        state.mtimeMs = 0
        this.scheduleRetry()
      } else {
        state.status = 'ok'
        state.writable = writable
        state.error = undefined
        state.tree = parsed.tree
        state.mtimeMs = st.mtimeMs
        state.size = st.size
        const hash = hashOf(text)
        if (hash !== state.hash) await this.writeCache(sourceId, text)
        state.hash = hash
      }
    } catch (err) {
      if (state.status === 'ok' && state.tree.length > 0) {
        // keep the tree that was read last
      } else {
        state.tree = (await this.readCache(sourceId)) ?? []
      }
      state.status = 'offline'
      state.writable = false
      state.error = t('The file is not reachable: {msg}', { msg: messageOf(err) })
      state.mtimeMs = 0
    }
    const after = JSON.stringify([state.status, state.writable, state.error, state.hash])
    if (before !== after || force) this.onChange(this.views())
  }
}
