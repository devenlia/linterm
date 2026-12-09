import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { RDP_NAME_MAX, RDP_SAVE_DEPTH_MAX } from '@shared/rdpFiles'
import { numberedFileName, sanitizeFileNamePart } from '@shared/sessionLog'

interface Batch {
  root: string
  /** Top-level name in the copied collection → name used in the target folder */
  tops: Map<string, string>
  files: Set<string>
}

interface OpenFile {
  batch: string
  path: string
  handle: FileHandle
}

/**
 * Saves files copied on a remote computer into a folder the user selected. The names come from
 * the remote computer and are untrusted: every part is sanitized again here, everything stays
 * inside the folder, and existing files are never overwritten (a free name such as
 * "report-2.pdf" is used instead).
 */
export class RdpFileSaver {
  private batches = new Map<string, Batch>()
  private open = new Map<string, OpenFile>()
  /** Target folders of recent saves, to show them after the save ended */
  private folders = new Map<string, string>()

  /** Starts saving into `root` (a folder the user selected) */
  begin(root: string): string {
    const id = randomUUID()
    this.batches.set(id, { root, tops: new Map(), files: new Set() })
    this.folders.set(id, root)
    if (this.folders.size > 20) this.folders.delete(this.folders.keys().next().value!)
    return id
  }

  /**
   * Creates a folder or an empty file for an entry, given as path parts. Returns the id for
   * `write`/`close` of a file, null for a folder.
   */
  async create(batchId: string, parts: string[], directory: boolean): Promise<string | null> {
    const b = this.batches.get(batchId)
    if (!b) throw new Error('Unknown save batch')
    if (parts.length === 0 || parts.length > RDP_SAVE_DEPTH_MAX || parts.some((p) => p.length > RDP_NAME_MAX)) {
      throw new Error('Invalid file name')
    }
    const safe = parts.map(sanitizeFileNamePart)
    const top = safe[0]!
    let topName = b.tops.get(top.toLowerCase())
    const isTop = safe.length === 1
    if (topName === undefined) {
      // Folders of the collection may arrive after their content; create them as folders
      topName = await this.freeName(b.root, top, isTop && !directory ? 'file' : 'dir')
      b.tops.set(top.toLowerCase(), topName)
      if (isTop && !directory) return this.track(batchId, b, join(b.root, topName), true)
    } else if (isTop) {
      return null // a folder listed again, or a duplicate entry
    }
    const target = join(b.root, topName, ...safe.slice(1))
    const rel = relative(b.root, target)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Invalid file name')
    if (directory) {
      await fs.mkdir(target, { recursive: true })
      return null
    }
    await fs.mkdir(dirname(target), { recursive: true })
    return this.track(batchId, b, target, false)
  }

  folderOf(batchId: string): string | undefined {
    return this.folders.get(batchId)
  }

  async write(fileId: string, data: Uint8Array): Promise<void> {
    const f = this.open.get(fileId)
    if (!f) throw new Error('Unknown file')
    await f.handle.write(data)
  }

  /** Finishes a file; `ok` false removes what was written */
  async close(fileId: string, ok: boolean): Promise<void> {
    const f = this.open.get(fileId)
    if (!f) return
    this.open.delete(fileId)
    this.batches.get(f.batch)?.files.delete(fileId)
    await f.handle.close()
    if (!ok) await fs.rm(f.path, { force: true })
  }

  /** Ends a batch; files still open are removed (incomplete) */
  async end(batchId: string): Promise<void> {
    const b = this.batches.get(batchId)
    if (!b) return
    this.batches.delete(batchId)
    for (const id of [...b.files]) await this.close(id, false)
  }

  async endAll(): Promise<void> {
    for (const id of [...this.batches.keys()]) await this.end(id)
  }

  /** Opens the file for writing; `created`: reserved by freeName, otherwise created here without overwriting */
  private async track(batchId: string, b: Batch, path: string, created: boolean): Promise<string> {
    const f = created ? { handle: await fs.open(path, 'r+'), path } : await this.openFree(path)
    const id = randomUUID()
    this.open.set(id, { batch: batchId, ...f })
    b.files.add(id)
    return id
  }

  private async openFree(path: string): Promise<{ handle: FileHandle; path: string }> {
    const dir = dirname(path)
    const name = basename(path)
    for (let n = 1; n < 1000; n++) {
      const p = join(dir, numberedFileName(name, n))
      try {
        return { handle: await fs.open(p, 'wx'), path: p }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
    }
    throw new Error('No free file name')
  }

  /** A name in `root` that does not exist yet; creates it right away so it stays reserved */
  private async freeName(root: string, name: string, kind: 'file' | 'dir'): Promise<string> {
    for (let n = 1; n < 1000; n++) {
      const candidate = numberedFileName(name, n)
      const p = join(root, candidate)
      try {
        if (kind === 'dir') await fs.mkdir(p)
        else await (await fs.open(p, 'wx')).close()
        return candidate
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
    }
    throw new Error('No free file name')
  }
}
