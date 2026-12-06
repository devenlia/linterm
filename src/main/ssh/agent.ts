import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createAgent, utils, type ParsedKey } from 'ssh2'
import type { AgentStatus, KeyInfo, Settings } from '@shared/types'
import { fingerprint } from './KnownHosts'
import { t } from '@shared/i18n'

const WINDOWS_OPENSSH_PIPE = '\\\\.\\pipe\\openssh-ssh-agent'

async function isSocket(path: string): Promise<boolean> {
  try {
    return (await fs.stat(path)).isSocket()
  } catch {
    return false
  }
}

/** Bekannte Orte, an denen Agents ihren Socket ablegen (falls SSH_AUTH_SOCK fehlt, z. B. beim Start aus dem Menü). */
export function knownAgentSockets(): string[] {
  const runtime = process.env.XDG_RUNTIME_DIR || (process.getuid ? `/run/user/${process.getuid()}` : '')
  const home = homedir()
  return [
    ...(runtime
      ? [
          join(runtime, 'gcr', 'ssh'), // GNOME / Cinnamon (gcr-ssh-agent)
          join(runtime, 'keyring', 'ssh'), // ältere GNOME-Keyring-Versionen
          join(runtime, 'ssh-agent.socket'), // systemd-User-Dienst
          join(runtime, 'openssh_agent'),
          join(runtime, 'gnupg', 'S.gpg-agent.ssh') // GnuPG
        ]
      : []),
    join(home, '.1password', 'agent.sock'),
    join(home, '.bitwarden-ssh-agent.sock'),
    join(home, '.ssh', 'agent.sock')
  ]
}

/** Ermittelt den zu verwendenden Agent-Socket. */
export async function resolveAgentSocket(settings: Settings): Promise<{ socket: string | null; source: AgentStatus['source'] }> {
  if (settings.agentSocket) {
    const custom = settings.agentSocket.startsWith('~/') ? join(homedir(), settings.agentSocket.slice(2)) : settings.agentSocket
    return { socket: custom, source: 'custom' }
  }
  if (process.platform === 'win32') {
    return { socket: process.env.SSH_AUTH_SOCK || WINDOWS_OPENSSH_PIPE, source: process.env.SSH_AUTH_SOCK ? 'env' : 'detected' }
  }
  const env = process.env.SSH_AUTH_SOCK
  if (env && (await isSocket(env))) return { socket: env, source: 'env' }
  for (const candidate of knownAgentSockets()) {
    if (await isSocket(candidate)) return { socket: candidate, source: 'detected' }
  }
  return { socket: null, source: null }
}

/** Fragt den Agent nach seinen Schlüsseln (zeigt, ob er funktioniert). */
export async function agentStatus(settings: Settings): Promise<AgentStatus> {
  const { socket, source } = await resolveAgentSocket(settings)
  if (!socket) return { socket: null, source: null, identities: [] }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ socket, source, identities: [], error: t('The agent is not responding.') }), 3000)
    try {
      createAgent(socket).getIdentities((err, keys) => {
        clearTimeout(timer)
        if (err) return resolve({ socket, source, identities: [], error: t('The agent is not reachable: {msg}', { msg: err.message }) })
        resolve({
          socket,
          source,
          identities: (keys ?? []).flatMap((raw) => {
            const k = (typeof raw === 'object' && raw !== null && 'getPublicSSH' in raw ? raw : utils.parseKey(raw as Buffer)) as ParsedKey | Error
            if (k instanceof Error) return []
            return [{ type: k.type, comment: k.comment, fingerprint: fingerprint(k.getPublicSSH()) }]
          })
        })
      })
    } catch (err) {
      clearTimeout(timer)
      resolve({ socket, source, identities: [], error: (err as Error).message })
    }
  })
}

export async function inspectKey(path: string): Promise<KeyInfo> {
  const full = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  const data = await fs.readFile(full).catch(() => {
    throw new Error(t('“{path}” could not be read.', { path }))
  })
  const parsed = utils.parseKey(data)
  if (parsed instanceof Error) {
    if (/encrypted|passphrase/i.test(parsed.message)) {
      // Öffentlichen Teil aus der .pub-Datei lesen, falls vorhanden
      const pub = await fs.readFile(full + '.pub', 'utf8').catch(() => null)
      const pubKey = pub ? utils.parseKey(pub) : null
      if (pubKey && !(pubKey instanceof Error)) {
        return { type: pubKey.type, comment: pubKey.comment, fingerprint: fingerprint(pubKey.getPublicSSH()), encrypted: true }
      }
      return { type: t('encrypted'), comment: '', fingerprint: '', encrypted: true }
    }
    throw new Error(t('The file is not a valid private SSH key.'))
  }
  const key = Array.isArray(parsed) ? (parsed[0] as ParsedKey) : parsed
  if (!key.isPrivateKey()) throw new Error(t('The file is a public key. Select the private key file (without “.pub”).'))
  return { type: key.type, comment: key.comment, fingerprint: fingerprint(key.getPublicSSH()), encrypted: false }
}

export async function checkPassphrase(path: string, passphrase: string): Promise<boolean> {
  const full = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  const data = await fs.readFile(full)
  return !(utils.parseKey(data, passphrase) instanceof Error)
}

/** Private Schlüssel in ~/.ssh finden (Dateien mit passender .pub-Datei oder id_*). */
export async function findLocalKeys(): Promise<string[]> {
  const dir = join(homedir(), '.ssh')
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }
  const out: string[] = []
  for (const name of names.sort()) {
    if (name.endsWith('.pub') || name.startsWith('known_hosts') || name === 'config' || name === 'authorized_keys') continue
    const full = join(dir, name)
    try {
      const st = await fs.stat(full)
      if (!st.isFile() || st.size > 64 * 1024) continue
      const head = (await fs.readFile(full, 'utf8')).slice(0, 100)
      if (/-----BEGIN .*PRIVATE KEY-----|PuTTY-User-Key-File/.test(head)) out.push(full)
    } catch {
      /* überspringen */
    }
  }
  return out
}

/** Standardschlüssel, die auch OpenSSH ohne weitere Angabe probiert. */
export function defaultKeyPaths(): string[] {
  const dir = join(homedir(), '.ssh')
  return ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((n) => join(dir, n))
}
