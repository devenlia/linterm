import { SessionConfigSchema, type SessionNode } from './types'

/**
 * One-off connections ("user@host" in the command palette) are not saved as sessions. Their target is
 * part of the session ID, so the renderer and the main process derive the same session from the ID.
 */

const PREFIX = 'once:'
/** Longest session ID accepted by the main process */
const ID_MAX = 200

export interface Target {
  /** Empty: default credentials, or requested when connecting */
  username: string
  host: string
  port?: number
}

/** Recognizes "user@host", "host.example.com" and "host:port" (a plain word is a search, not a host) */
export function parseTarget(text: string): Target | null {
  const m = /^(?:([^@\s]+)@)?([a-zA-Z0-9.\-_]+|\[[0-9a-fA-F:]+\])(?::(\d{1,5}))?$/.exec(text.trim())
  if (!m || !m[2] || (!m[1] && !m[2].includes('.') && !m[3])) return null
  const port = m[3] ? Number(m[3]) : undefined
  if (port !== undefined && (port < 1 || port > 65535)) return null
  return { username: m[1] ?? '', host: m[2].replace(/^\[|\]$/g, ''), port }
}

/** Session ID of a one-off connection; null if the target is too long */
export function oneOffId({ username, host, port = 22 }: Target): string | null {
  const id = `${PREFIX}${encodeURIComponent(username)}@${host}:${port}`
  return id.length <= ID_MAX ? id : null
}

export function isOneOffId(id: string): boolean {
  return id.startsWith(PREFIX)
}

/** The unsaved session behind the ID of a one-off connection; undefined for all other IDs */
export function oneOffSession(id: string): SessionNode | undefined {
  if (!isOneOffId(id) || id.length > ID_MAX) return undefined
  const m = /^([^@]*)@(.+):(\d{1,5})$/.exec(id.slice(PREFIX.length))
  if (!m) return undefined
  let username: string
  try {
    username = decodeURIComponent(m[1]!)
  } catch {
    return undefined
  }
  const host = m[2]!
  const port = Number(m[3])
  // Keys first, then the password (see SshManager), like an SSH client without a configuration for the host
  const config = SessionConfigSchema.safeParse({ protocol: 'ssh', host, port, username, auth: 'agent' })
  if (!config.success) return undefined
  const shownHost = host.includes(':') ? `[${host}]` : host
  const name = `${username ? `${username}@` : ''}${shownHost}${port === 22 ? '' : `:${port}`}`
  return { id, kind: 'session', name, config: config.data }
}
