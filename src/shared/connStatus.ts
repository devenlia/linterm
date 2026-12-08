import type { ConnStatus } from './types'

/** Minimal view of an open connection, enough to derive the status shown in the session tree */
export interface ConnStatusSource {
  kind: 'ssh' | 'local' | 'rdp'
  /** Empty for local terminals */
  sessionId: string
  status: ConnStatus
}

const RANK: Record<ConnStatus, number> = { ready: 4, connecting: 3, error: 2, closed: 2, idle: 1 }

/**
 * Best connection status per session over all open connections (SSH and RDP).
 * Local terminals belong to no session and are ignored.
 */
export function sessionStatuses(conns: Iterable<ConnStatusSource>): Map<string, ConnStatus> {
  const map = new Map<string, ConnStatus>()
  for (const c of conns) {
    if (c.kind === 'local' || !c.sessionId) continue
    const prev = map.get(c.sessionId)
    if (!prev || RANK[c.status] > RANK[prev]) map.set(c.sessionId, c.status)
  }
  return map
}
