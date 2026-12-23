import { promises as fs } from 'node:fs'
import { basename, dirname } from 'node:path'
import { logger } from '../log/AppLog'

const log = logger('store')
import type { z } from 'zod'

/** Waiting times (ms) before the next attempts to replace a file that is in use */
const REPLACE_RETRIES = [10, 25, 50, 100, 200, 400]

/** On Windows a file cannot be replaced while another program (virus scanner, backup, search index) has it open for a moment. */
async function replace(from: string, to: string): Promise<void> {
  for (const wait of REPLACE_RETRIES) {
    try {
      return await fs.rename(from, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw err
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  await fs.rename(from, to)
}

/**
 * JSON-Datei mit Schema-Prüfung, atomarem Schreiben und Backup.
 * - Schreiben: erst in eine temporäre Datei, dann umbenennen (nie halb geschriebene Dateien).
 * - Vor jedem Überschreiben wird die vorige Version als `.bak` behalten.
 * - Ist die Datei kaputt, wird sie beiseitegelegt und das Backup verwendet.
 * - Schreibvorgänge laufen strikt nacheinander.
 */
export class JsonFile<T> {
  /** Writes of all files that have not finished yet */
  private static pending = new Set<Promise<unknown>>()

  /** Whether any file is being written right now */
  static writing(): boolean {
    return JsonFile.pending.size > 0
  }

  /** Resolves once all writes started so far have finished (successfully or not), e.g. before the app quits */
  static async whenIdle(): Promise<void> {
    while (JsonFile.pending.size > 0) await Promise.allSettled([...JsonFile.pending])
  }

  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    readonly path: string,
    private readonly schema: z.ZodType<T>,
    private readonly fallback: () => T
  ) {}

  async load(): Promise<T> {
    const primary = await this.tryRead(this.path)
    if (primary.kind === 'ok') return primary.value
    if (primary.kind === 'missing') {
      const bak = await this.tryRead(this.path + '.bak')
      return bak.kind === 'ok' ? bak.value : this.fallback()
    }
    // Datei existiert, ist aber kaputt → beiseitelegen, Backup versuchen.
    log.warn('A data file is damaged or invalid and was set aside', { store: basename(this.path) })
    await fs
      .rename(this.path, `${this.path}.corrupt-${Date.now()}`)
      .catch(() => undefined)
    const bak = await this.tryRead(this.path + '.bak')
    if (bak.kind === 'ok') {
      log.warn('The backup of a data file was restored', { store: basename(this.path) })
      await this.save(bak.value)
      return bak.value
    }
    log.warn('No usable backup of a data file exists; defaults are used', { store: basename(this.path) })
    return this.fallback()
  }

  save(value: T): Promise<void> {
    const run = this.queue.then(() => this.write(value))
    // Errors must not block the queue
    this.queue = run.catch(() => undefined)
    JsonFile.pending.add(run)
    const done = (): void => void JsonFile.pending.delete(run)
    run.then(done, done)
    return run
  }

  /** Deletes the backup, e.g. when it still holds data that must not stay on disk. */
  async removeBackup(): Promise<void> {
    await this.queue
    await fs.rm(this.path + '.bak', { force: true })
  }

  private async write(value: T): Promise<void> {
    const parsed = this.schema.parse(value)
    const json = JSON.stringify(parsed, null, 2) + '\n'
    await fs.mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp-${process.pid}-${Date.now()}`
    const handle = await fs.open(tmp, 'w', 0o600)
    try {
      await handle.writeFile(json, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      await fs.copyFile(this.path, this.path + '.bak')
    } catch {
      /* noch keine Datei vorhanden */
    }
    await replace(tmp, this.path)
  }

  private async tryRead(
    path: string
  ): Promise<{ kind: 'ok'; value: T } | { kind: 'missing' } | { kind: 'corrupt' }> {
    let raw: string
    try {
      raw = await fs.readFile(path, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' }
      return { kind: 'corrupt' }
    }
    try {
      const result = this.schema.safeParse(JSON.parse(raw))
      return result.success ? { kind: 'ok', value: result.data } : { kind: 'corrupt' }
    } catch {
      return { kind: 'corrupt' }
    }
  }
}
