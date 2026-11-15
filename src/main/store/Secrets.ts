import { z } from 'zod'
import { JsonFile } from './JsonFile'
import { t } from '@shared/i18n'

export interface Encryptor {
  available(): boolean
  backend(): string
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

const EntrySchema = z.object({
  password: z.string().optional(),
  passphrase: z.string().optional(),
  /** sudo-Passwort (für den Dateibrowser) */
  sudo: z.string().optional()
})
const SecretsFileSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), EntrySchema)
})
type SecretsFile = z.infer<typeof SecretsFileSchema>
export type SecretKind = 'password' | 'passphrase' | 'sudo'

/**
 * Verschlüsselt gespeicherte Passwörter/Passphrasen.
 * Klartext verlässt nie den Main-Prozess.
 */
export class Secrets {
  private readonly file: JsonFile<SecretsFile>
  private data: SecretsFile | null = null

  constructor(
    path: string,
    private readonly enc: Encryptor
  ) {
    this.file = new JsonFile(path, SecretsFileSchema, () => ({ version: 1, entries: {} }))
  }

  info(): { available: boolean; backend: string } {
    return { available: this.enc.available(), backend: this.enc.backend() }
  }

  private async getData(): Promise<SecretsFile> {
    if (!this.data) this.data = await this.file.load()
    return this.data
  }

  async has(sessionId: string): Promise<{ password: boolean; passphrase: boolean }> {
    const entry = (await this.getData()).entries[sessionId]
    return { password: !!entry?.password, passphrase: !!entry?.passphrase }
  }

  async get(sessionId: string, kind: SecretKind): Promise<string | undefined> {
    if (!this.enc.available()) return undefined
    const value = (await this.getData()).entries[sessionId]?.[kind]
    if (!value) return undefined
    try {
      return this.enc.decrypt(Buffer.from(value, 'base64'))
    } catch {
      // z. B. Schlüsselbund gewechselt – Eintrag ist unbrauchbar.
      await this.remove(sessionId, kind)
      return undefined
    }
  }

  async set(sessionId: string, kind: SecretKind, value: string): Promise<void> {
    if (!this.enc.available()) throw new Error(t('No secure keyring available'))
    const data = await this.getData()
    const encrypted = this.enc.encrypt(value).toString('base64')
    const next: SecretsFile = {
      ...data,
      entries: { ...data.entries, [sessionId]: { ...data.entries[sessionId], [kind]: encrypted } }
    }
    await this.file.save(next)
    this.data = next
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
    const next = { ...data, entries }
    await this.file.save(next)
    this.data = next
  }

  /** Entfernt Einträge zu Sessions, die es nicht mehr gibt. */
  async prune(existingIds: ReadonlySet<string>): Promise<void> {
    const data = await this.getData()
    const stale = Object.keys(data.entries).filter((id) => !existingIds.has(id))
    if (stale.length === 0) return
    const entries = { ...data.entries }
    for (const id of stale) delete entries[id]
    const next = { ...data, entries }
    await this.file.save(next)
    this.data = next
  }
}
