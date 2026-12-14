import { createHash } from 'node:crypto'
import { z } from 'zod'
import { JsonFile } from './JsonFile'

const TrustedCommandsSchema = z.object({
  version: z.literal(1),
  /** Session ID (prefixed ID of a shared session) → SHA-256 of the start command the user allowed */
  commands: z.record(z.string().max(500), z.string().regex(/^[0-9a-f]{64}$/))
})
type TrustedCommandsFile = z.infer<typeof TrustedCommandsSchema>

export function startCommandHash(command: string): string {
  return createHash('sha256').update(command, 'utf8').digest('hex')
}

/**
 * Start commands of shared sessions that the user allowed to run. A shared session file can be changed
 * by everyone who can write it, so its start command runs only after the user saw it, and again only
 * after a change. Kept per user in `trusted_commands.json`; only the hash of the command is stored.
 */
export class StartCommandTrust {
  private readonly file: JsonFile<TrustedCommandsFile>
  private data: TrustedCommandsFile | null = null

  constructor(path: string) {
    this.file = new JsonFile(path, TrustedCommandsSchema, () => ({ version: 1, commands: {} }))
  }

  private async getData(): Promise<TrustedCommandsFile> {
    if (!this.data) this.data = await this.file.load()
    return this.data
  }

  /** 'trusted': this command was allowed; 'changed': another command of this session was allowed; 'unknown': none */
  async check(sessionId: string, command: string): Promise<'trusted' | 'changed' | 'unknown'> {
    const known = (await this.getData()).commands[sessionId]
    if (known === undefined) return 'unknown'
    return known === startCommandHash(command) ? 'trusted' : 'changed'
  }

  async trust(sessionId: string, command: string): Promise<void> {
    const data = await this.getData()
    const next: TrustedCommandsFile = { ...data, commands: { ...data.commands, [sessionId]: startCommandHash(command) } }
    this.data = next
    await this.file.save(next)
  }

  /** Forgets the entries whose session ID starts with `prefix` (e.g. a shared file that was removed) */
  async forgetPrefix(prefix: string): Promise<void> {
    const data = await this.getData()
    const commands = Object.fromEntries(Object.entries(data.commands).filter(([id]) => !id.startsWith(prefix)))
    if (Object.keys(commands).length === Object.keys(data.commands).length) return
    this.data = { ...data, commands }
    await this.file.save(this.data)
  }
}
