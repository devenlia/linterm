import { create } from 'zustand'
import type { TransferEvent } from '@shared/types'
import { api } from '@/lib/util'

interface TransfersState {
  byId: Record<string, TransferEvent>
  order: string[]
  clearFinished(connId: string): void
}

export const useTransfers = create<TransfersState>((set, get) => ({
  byId: {},
  order: [],
  clearFinished(connId) {
    const { byId, order } = get()
    const keep = order.filter((id) => {
      const t = byId[id]
      return t && (t.connId !== connId || t.status === 'running')
    })
    set({ order: keep, byId: Object.fromEntries(keep.map((id) => [id, byId[id]!])) })
  }
}))

/** Wird aufgerufen, wenn eine Übertragung fertig ist (z. B. um die Liste neu zu laden). */
const finishedListeners = new Set<(e: TransferEvent) => void>()
export function onTransferFinished(fn: (e: TransferEvent) => void): () => void {
  finishedListeners.add(fn)
  return () => finishedListeners.delete(fn)
}

api.sftp.onTransfer((e) => {
  const { byId, order } = useTransfers.getState()
  useTransfers.setState({
    byId: { ...byId, [e.id]: e },
    order: order.includes(e.id) ? order : [...order, e.id]
  })
  if (e.status !== 'running') for (const fn of finishedListeners) fn(e)
})
