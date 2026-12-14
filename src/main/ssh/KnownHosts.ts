import { createHash } from 'node:crypto'
import { z } from 'zod'
import { JsonFile } from '../store/JsonFile'
import { t } from '@shared/i18n'

/** Fingerprint im OpenSSH-Format, z. B. "SHA256:abc…" */
export function fingerprint(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
}

/** Liest den Schlüsseltyp (z. B. "ssh-ed25519") aus dem SSH-Wire-Format. */
export function keyType(key: Buffer): string {
  if (key.length < 4) return t('unknown')
  const len = key.readUInt32BE(0)
  if (len <= 0 || len > 64 || 4 + len > key.length) return t('unknown')
  return key.subarray(4, 4 + len).toString('ascii')
}

const KnownHostsSchema = z.object({
  version: z.literal(1),
  hosts: z.record(
    z.string(),
    z.object({ keyType: z.string(), fingerprint: z.string(), added: z.string() })
  )
})
type KnownHostsFile = z.infer<typeof KnownHostsSchema>

export function hostKeyId(host: string, port: number): string {
  return `${host.toLowerCase()}:${port}`
}

export class KnownHosts {
  private readonly file: JsonFile<KnownHostsFile>
  private data: KnownHostsFile | null = null

  constructor(path: string) {
    this.file = new JsonFile(path, KnownHostsSchema, () => ({ version: 1, hosts: {} }))
  }

  private async getData(): Promise<KnownHostsFile> {
    if (!this.data) this.data = await this.file.load()
    return this.data
  }

  async get(host: string, port: number): Promise<{ keyType: string; fingerprint: string } | undefined> {
    return (await this.getData()).hosts[hostKeyId(host, port)]
  }

  /** Hosts and fingerprints of all trusted keys (to redact them from exported logs) */
  async entries(): Promise<{ host: string; fingerprint: string }[]> {
    return Object.entries((await this.getData()).hosts).map(([id, entry]) => ({
      // "host:port", RDP: "rdp:host:port"
      host: id.replace(/^rdp:/, '').replace(/:\d+$/, ''),
      fingerprint: entry.fingerprint
    }))
  }

  async trust(host: string, port: number, type: string, fp: string): Promise<void> {
    const data = await this.getData()
    const next: KnownHostsFile = {
      ...data,
      hosts: {
        ...data.hosts,
        [hostKeyId(host, port)]: { keyType: type, fingerprint: fp, added: new Date().toISOString() }
      }
    }
    await this.file.save(next)
    this.data = next
  }
}
