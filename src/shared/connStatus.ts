import type { ConnStatus, Protocol } from './types'

/** Minimal view of an open connection, enough to derive the status shown in the session tree */
export interface ConnStatusSource {
  kind: Protocol | 'local' | 'remoting'
  /** Empty for local terminals */
  sessionId: string
  status: ConnStatus
}

const RANK: Record<ConnStatus, number> = { ready: 4, connecting: 3, error: 2, closed: 2, idle: 1 }

/**
 * Best connection status per session over all open connections of all types.
 * Local terminals belong to no session and are ignored, as are Windows action tabs (they hold no connection).
 */
export function sessionStatuses(conns: Iterable<ConnStatusSource>): Map<string, ConnStatus> {
  const map = new Map<string, ConnStatus>()
  for (const c of conns) {
    if (c.kind === 'local' || c.kind === 'remoting' || !c.sessionId) continue
    const prev = map.get(c.sessionId)
    if (!prev || RANK[c.status] > RANK[prev]) map.set(c.sessionId, c.status)
  }
  return map
}
