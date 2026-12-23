import { z } from 'zod'
import { JsonFile } from './JsonFile'
import { t } from '@shared/i18n'
import {
  MASTER_PASSWORD_MIN_LENGTH,
  type MasterPasswordRequest,
  type MasterPasswordResponse,
  type VaultState
} from '@shared/types'
import {
  createDataKey,
  decryptEntry,
  DEFAULT_KDF,
  encryptEntry,
  KdfSchema,
  unwrapDataKey,
  wrapDataKey,
  WrongMasterPassword,
  type KdfParams
} from './vault'

/** Encryption of the operating system (Electron safeStorage). */
export interface Encryptor {
  available(): boolean
  backend(): string
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

/** Asks the user for the master password. */
export type MasterPasswordPrompt = (request: MasterPasswordRequest) => Promise<MasterPasswordResponse>

export interface SecretsOptions {
  prompt: MasterPasswordPrompt
  /** Minutes without use after which the saved passwords are locked again; 0 = never */
  autoLockMinutes?: () => number
  /** Whether passwords may be saved and used; missing: yes */
  allowed?: () => boolean
  /** Lower values only for tests */
  kdf?: KdfParams
  /** Called when the state (off, locked, unlocked) changes */
  onChange?: (state: VaultState) => void
}

const EntrySchema = z.object({
  password: z.string().optional(),
  passphrase: z.string().optional(),
  /** sudo password (file browser and actions) */
  sudo: z.string().optional()
})
const Entries = z.record(z.string(), EntrySchema)

/** Version 1 (up to 1.1.x): every value encrypted with the keyring of the operating system only. */
const SecretsFileV1Schema = z.object({ version: z.literal(1), entries: Entries })

const VaultSchema = z.object({
  kdf: KdfSchema,
  /** Data key wrapped with the master password (base64) */
  key: z.string().min(1).max(10_000),
  /** `key` is additionally encrypted with the keyring of the operating system */
  os: z.boolean()
})

/** Version 2: values encrypted with a data key that is protected by the master password. */
const SecretsFileV2Schema = z.object({ version: z.literal(2), vault: VaultSchema.optional(), entries: Entries })

const SecretsFileSchema = z.discriminatedUnion('version', [SecretsFileV1Schema, SecretsFileV2Schema])
type SecretsFile = z.infer<typeof SecretsFileSchema>
type Vault = z.infer<typeof VaultSchema>
export type SecretKind = 'password' | 'passphrase' | 'sudo'

const KINDS: SecretKind[] = ['password', 'passphrase', 'sudo']
/** Wrong master passwords accepted in one prompt sequence before it is cancelled */
const MAX_ATTEMPTS = 5

/**
 * Saved passwords, passphrases and sudo passwords.
 * Plain text never leaves the main process. Reading or saving requires the master password,
 * which is requested once and kept (as the derived data key) until the app quits or is locked.
 */
export class Secrets {
  private readonly file: JsonFile<SecretsFile>
  private data: SecretsFile | null = null
  private dataKey: Buffer | null = null
  private acquiring: Promise<Buffer | null> | null = null
  private lockTimer: NodeJS.Timeout | null = null
  private readonly kdf: KdfParams

  constructor(
    path: string,
    private readonly enc: Encryptor,
    private readonly opts: SecretsOptions
  ) {
    this.file = new JsonFile(path, SecretsFileSchema, () => ({ version: 2, entries: {} }))
    this.kdf = opts.kdf ?? DEFAULT_KDF
  }

  private get allowed(): boolean {
    return this.opts.allowed?.() ?? true
  }

  /**
   * Saving is possible unless an administrator turned it off: the master password works without a
   * keyring of the operating system.
   */
  info(): { available: boolean; backend: string } {
    return { available: this.allowed, backend: this.enc.available() ? this.enc.backend() : 'none' }
  }

  async status(): Promise<{ state: VaultState; legacy: number; keyring: boolean; backend: string }> {
    const data = await this.getData()
    return {
      state: await this.state(),
      legacy: this.legacyCount(data),
      keyring: data.version === 2 && !!data.vault?.os,
      backend: this.info().backend
    }
  }

  private async state(): Promise<VaultState> {
    const data = await this.getData()
    if (data.version !== 2 || !data.vault) return 'off'
    if (this.dataKey) return 'unlocked'
    return this.readable(data.vault) ? 'locked' : 'unreadable'
  }

  private legacyCount(data: SecretsFile): number {
    return data.version === 1 ? Object.keys(data.entries).length : 0
  }

  private async getData(): Promise<SecretsFile> {
    if (!this.data) this.data = await this.file.load()
    return this.data
  }

  private async write(next: SecretsFile): Promise<void> {
    await this.file.save(next)
    this.data = next
  }

  async has(sessionId: string): Promise<{ password: boolean; passphrase: boolean }> {
    const entry = (await this.getData()).entries[sessionId]
    return { password: !!entry?.password, passphrase: !!entry?.passphrase }
  }

  /** Whether a value is saved, without asking for the master password */
  async isSaved(sessionId: string, kind: SecretKind): Promise<boolean> {
    return !!(await this.getData()).entries[sessionId]?.[kind]
  }

  /** Returns the saved value. Asks for the master password if needed; `undefined` if the user cancels. */
  /** Values saved before an administrator turned saving off are kept, but not used */
  async get(sessionId: string, kind: SecretKind): Promise<string | undefined> {
    if (!this.allowed) return undefined
    if (!(await this.getData()).entries[sessionId]?.[kind]) return undefined
    const key = await this.acquire('read')
    if (!key) return undefined
    // Read again: the prompt may have migrated or reset the file
    const data = await this.getData()
    const value = data.entries[sessionId]?.[kind]
    if (!value || data.version !== 2) return undefined
    try {
      return decryptEntry(key, sessionId, kind, value)
    } catch {
      // Entry was changed or belongs to another data key and cannot be used
      await this.remove(sessionId, kind)
      return undefined
    }
  }

  /** Saves a value. Asks for (or to set up) the master password; throws if the user cancels. */
  async set(sessionId: string, kind: SecretKind, value: string): Promise<void> {
    if (!this.allowed) throw new Error(t('This function was turned off by your administrator.'))
    const key = await this.acquire('write')
    const data = await this.getData()
    if (!key || data.version !== 2) throw new Error(t('The password was not saved because the master password was not entered.'))
    const encrypted = encryptEntry(key, sessionId, kind, value)
    await this.write({
      ...data,
      entries: { ...data.entries, [sessionId]: { ...data.entries[sessionId], [kind]: encrypted } }
    })
  }

  async remove(sessionId: string, kind?: SecretKind): Promise<void> {
    const data = await this.getData()
    const entry = data.entries[sessionId]
    if (!entry) return
    const entries = { ...data.entries }
    if (kind) {
      const rest = { ...entry }
      delete rest[kind]
      if (rest.password || rest.passphrase || rest.sudo) entries[sessionId] = rest
      else delete entries[sessionId]
    } else {
      delete entries[sessionId]
    }
    await this.write({ ...data, entries })
  }

  /** Removes the entries of all sessions whose ID starts with the prefix (e.g. a removed shared file). */
  async removeByPrefix(prefix: string): Promise<void> {
    const data = await this.getData()
    const stale = Object.keys(data.entries).filter((id) => id.startsWith(prefix))
    if (stale.length === 0) return
    const entries = { ...data.entries }
    for (const id of stale) delete entries[id]
    await this.write({ ...data, entries })
  }

  /** Removes the entries whose ID starts with the prefix, except the IDs in `keep`. */
  async pruneByPrefix(prefix: string, keep: ReadonlySet<string>): Promise<void> {
    const data = await this.getData()
    const stale = Object.keys(data.entries).filter((id) => id.startsWith(prefix) && !keep.has(id))
    if (stale.length === 0) return
    const entries = { ...data.entries }
    for (const id of stale) delete entries[id]
    await this.write({ ...data, entries })
  }

  /** Removes entries of sessions that no longer exist; IDs starting with one of keepPrefixes are kept. */
  async prune(existingIds: ReadonlySet<string>, keepPrefixes: readonly string[] = []): Promise<void> {
    const data = await this.getData()
    const stale = Object.keys(data.entries).filter((id) => !existingIds.has(id) && !keepPrefixes.some((p) => id.startsWith(p)))
    if (stale.length === 0) return
    const entries = { ...data.entries }
    for (const id of stale) delete entries[id]
    await this.write({ ...data, entries })
  }

  /* ---------------- Master password ---------------- */

  /**
   * Sets the first master password. Passwords saved by an older version are re-encrypted with it;
   * entries that cannot be decrypted any more are dropped.
   */
  async setup(master: string): Promise<void> {
    checkLength(master)
    const data = await this.getData()
    if (data.version === 2 && data.vault) throw new Error(t('A master password is already set.'))
    const { dataKey, kdf, wrapped } = await createDataKey(master, this.kdf)
    const entries: SecretsFile['entries'] = {}
    if (data.version === 1) {
      for (const [id, entry] of Object.entries(data.entries)) {
        const migrated: z.infer<typeof EntrySchema> = {}
        for (const kind of KINDS) {
          const plain = entry[kind] && this.legacyDecrypt(entry[kind])
          if (plain !== undefined && plain !== '') migrated[kind] = encryptEntry(dataKey, id, kind, plain)
        }
        if (Object.keys(migrated).length > 0) entries[id] = migrated
      }
    }
    await this.write({ version: 2, vault: this.makeVault(kdf, wrapped), entries })
    // The backup still holds the values encrypted only by the keyring of the operating system
    if (data.version === 1) await this.file.removeBackup()
    this.setKey(dataKey)
  }

  /** Changes the master password; only the data key is encrypted again. */
  async change(oldMaster: string, newMaster: string): Promise<void> {
    checkLength(newMaster)
    const data = await this.getData()
    if (data.version !== 2 || !data.vault) throw new Error(t('No master password is set.'))
    const key = await this.unwrap(data.vault, oldMaster)
    const { kdf, wrapped } = await wrapDataKey(key, newMaster, this.kdf)
    await this.write({ ...data, vault: this.makeVault(kdf, wrapped) })
    await this.file.removeBackup()
    this.setKey(key)
  }

  /** Unlocks with the given master password; throws `WrongMasterPassword` if it does not match. */
  async unlock(master: string): Promise<void> {
    const data = await this.getData()
    if (data.version !== 2 || !data.vault) throw new Error(t('No master password is set.'))
    this.setKey(await this.unwrap(data.vault, master))
  }

  /** Asks for the master password when the app starts, but only if saved passwords are locked and can be unlocked. */
  async unlockAtStart(): Promise<void> {
    if ((await this.state()) !== 'locked') return
    if (Object.keys((await this.getData()).entries).length === 0) return
    await this.acquire('read', true)
  }

  /** Forgets the data key; the master password is requested again on the next use. */
  lock(): void {
    if (this.lockTimer) clearTimeout(this.lockTimer)
    this.lockTimer = null
    if (!this.dataKey) return
    this.dataKey.fill(0)
    this.dataKey = null
    this.opts.onChange?.('locked')
  }

  /** Deletes all saved passwords and the master password (there is no way to recover them). */
  async reset(): Promise<void> {
    this.lock()
    await this.write({ version: 2, entries: {} })
    await this.file.removeBackup()
    this.opts.onChange?.('off')
  }

  /** Re-arms the auto-lock timer, e.g. after the setting changed. */
  touch(): void {
    if (this.lockTimer) clearTimeout(this.lockTimer)
    this.lockTimer = null
    const minutes = this.opts.autoLockMinutes?.() ?? 0
    if (!this.dataKey || minutes <= 0) return
    this.lockTimer = setTimeout(() => this.lock(), minutes * 60_000)
    this.lockTimer.unref?.()
  }

  private setKey(key: Buffer): void {
    if (this.dataKey && this.dataKey !== key) this.dataKey.fill(0)
    this.dataKey = key
    this.touch()
    this.opts.onChange?.('unlocked')
  }

  private makeVault(kdf: Vault['kdf'], wrapped: Buffer): Vault {
    // Additional layer: a copied file cannot be attacked offline on another computer
    if (this.enc.available()) {
      return { kdf, key: this.enc.encrypt(wrapped.toString('base64')).toString('base64'), os: true }
    }
    return { kdf, key: wrapped.toString('base64'), os: false }
  }

  private readable(vault: Vault): boolean {
    return !vault.os || this.enc.available()
  }

  private async unwrap(vault: Vault, master: string): Promise<Buffer> {
    let wrapped: Buffer
    if (vault.os) {
      if (!this.enc.available()) throw new Error(t('The saved passwords cannot be decrypted because the keyring is not available.'))
      try {
        wrapped = Buffer.from(this.enc.decrypt(Buffer.from(vault.key, 'base64')), 'base64')
      } catch {
        throw new Error(t('The saved passwords cannot be decrypted because the keyring is not available.'))
      }
    } else {
      wrapped = Buffer.from(vault.key, 'base64')
    }
    return unwrapDataKey(vault.kdf, wrapped, master)
  }

  private legacyDecrypt(value: string): string | undefined {
    if (!this.enc.available()) return undefined
    try {
      return this.enc.decrypt(Buffer.from(value, 'base64'))
    } catch {
      // e.g. the keyring was replaced: the entry cannot be used any more
      return undefined
    }
  }

  /**
   * Returns the data key and asks for the master password if needed.
   * Parallel callers (several connections at once) share one prompt.
   */
  private async acquire(purpose: 'read' | 'write', atStart = false): Promise<Buffer | null> {
    if (this.dataKey) {
      this.touch()
      return this.dataKey
    }
    this.acquiring ??= this.ask(purpose, atStart).finally(() => {
      this.acquiring = null
    })
    return this.acquiring
  }

  private async ask(purpose: 'read' | 'write', atStart: boolean): Promise<Buffer | null> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; ) {
      const data = await this.getData()
      if (data.version === 2 && data.vault) {
        if (!this.readable(data.vault)) {
          await this.opts.prompt({ mode: 'unreadable' })
          return null
        }
        const r = await this.opts.prompt({ mode: 'unlock', retry: attempt > 0, ...(atStart ? { atStart } : {}) })
        if (r.action === 'cancel') return null
        if (r.action === 'reset') {
          await this.reset()
          if (purpose === 'read') return null
          attempt++
          continue
        }
        try {
          await this.unlock(r.password)
          return this.dataKey
        } catch (err) {
          if (!(err instanceof WrongMasterPassword)) {
            await this.opts.prompt({ mode: 'unreadable' })
            return null
          }
          attempt++
        }
      } else {
        const r = await this.opts.prompt({ mode: 'setup', migrate: this.legacyCount(data) })
        if (r.action === 'cancel') return null
        if (r.action === 'reset') {
          await this.reset()
          if (purpose === 'read') return null
          attempt++
          continue
        }
        if (r.password.length < MASTER_PASSWORD_MIN_LENGTH) {
          attempt++
          continue
        }
        await this.setup(r.password)
        return this.dataKey
      }
    }
    return null
  }
}

function checkLength(master: string): void {
  if (master.length < MASTER_PASSWORD_MIN_LENGTH) {
    throw new Error(t('The master password must be at least {n} characters long.', { n: MASTER_PASSWORD_MIN_LENGTH }))
  }
}
