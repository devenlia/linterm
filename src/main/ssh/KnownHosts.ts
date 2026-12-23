import { createHash } from 'node:crypto'
import { z } from 'zod'
import { JsonFile } from '../store/JsonFile'
import { t } from '@shared/i18n'
import type { PromptRequest, PromptResponse } from '@shared/types'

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

/**
 * Host keys that an administrator approved, checked before the stored ones. `undefined`: there is no
 * rule for this host. A key that is not among the approved ones is refused; the user cannot accept it.
 * `host` starts with "rdp:" for the certificate of a remote desktop.
 */
export interface HostKeyRules {
  approved(host: string, port: number): readonly string[] | undefined
}

/** Where confirmed host keys are looked up and stored. */
export interface HostKeyStore {
  rules?: HostKeyRules
  get(host: string, port: number): Promise<{ fingerprint: string } | undefined>
  trust(host: string, port: number, type: string, fp: string): Promise<void>
}

/** SSH host key or TLS certificate that a server presented */
export interface PresentedKey {
  protocol: 'ssh' | 'rdp'
  host: string
  port: number
  /** SSH: key type, e.g. "ssh-ed25519"; RDP: subject of the certificate */
  description: string
  fingerprint: string
}

/**
 * The only place that decides whether the key of a server is accepted: rules of an administrator are
 * final. Otherwise, a stored key is accepted without a question, an unknown or changed key only after the user confirmed it. A confirmed key is stored.
 */
export async function verifyHostKey(
  store: HostKeyStore,
  key: PresentedKey,
  ask: (request: PromptRequest) => Promise<PromptResponse>
): Promise<boolean> {
  const { host, port, fingerprint: fp } = key
  const rdp = key.protocol === 'rdp'
  // An SSH server and a remote desktop on the same host and port number have separate entries
  const storedHost = rdp ? `rdp:${host}` : host
  const approved = store.rules?.approved(storedHost, port)
  if (approved?.includes(fp)) return true
  if (approved) {
    // Only informs the user: no answer accepts the key
    await ask({ kind: 'hostKey', host, port, keyType: rdp ? `${t('TLS certificate')} (${key.description})` : key.description, fingerprint: fp, approved: [...approved] })
    return false
  }
  const known = await store.get(storedHost, port)
  if (known?.fingerprint === fp) return true
  const res = await ask({
    kind: 'hostKey',
    host,
    port,
    keyType: rdp ? `${t('TLS certificate')} (${key.description})` : key.description,
    fingerprint: fp,
    previousFingerprint: known?.fingerprint
  })
  if (!res.ok) return false
  await store.trust(storedHost, port, rdp ? 'tls' : key.description, fp)
  return true
}

export class KnownHosts implements HostKeyStore {
  private readonly file: JsonFile<KnownHostsFile>
  private data: KnownHostsFile | null = null

  constructor(
    path: string,
    readonly rules?: HostKeyRules
  ) {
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
