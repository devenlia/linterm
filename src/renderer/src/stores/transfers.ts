import { create } from 'zustand'
import { addSample, type SpeedSample } from '@shared/files'
import type { TransferEvent, TransferStatus } from '@shared/types'
import { api } from '@/lib/util'

interface TransfersState {
  byId: Record<string, TransferEvent>
  order: string[]
  /** Progress over the last seconds of running transfers */
  speeds: Record<string, SpeedSample[]>
  /** Removes transfers that are not active from the list; unfinished files are deleted */
  remove(ids: string[]): void
  clearFinished(connId: string): void
}

const FINISHED: ReadonlySet<TransferStatus> = new Set(['done', 'error', 'cancelled'])

/** Something of the connection is still being transferred or waits for it */
export const hasActiveTransfers = (connId: string): boolean =>
  Object.values(useTransfers.getState().byId).some((e) => e.connId === connId && (e.status === 'running' || e.status === 'waiting'))

export const useTransfers = create<TransfersState>((set, get) => ({
  byId: {},
  order: [],
  speeds: {},
  remove(ids) {
    const drop = new Set(ids)
    const { byId, order } = get()
    const keep = order.filter((id) => !drop.has(id))
    set({ order: keep, byId: Object.fromEntries(keep.map((id) => [id, byId[id]!])) })
    api.sftp.forgetTransfers(ids)
  },
  clearFinished(connId) {
    const { byId, order, remove } = get()
    remove(order.filter((id) => byId[id]?.connId === connId && FINISHED.has(byId[id].status)))
  }
}))

/** Wird aufgerufen, wenn eine Übertragung fertig ist (z. B. um die Liste neu zu laden). */
const finishedListeners = new Set<(e: TransferEvent) => void>()
export function onTransferFinished(fn: (e: TransferEvent) => void): () => void {
  finishedListeners.add(fn)
  return () => finishedListeners.delete(fn)
}

/** Many files at once send many events: the list is updated a few times per second */
const FLUSH_MS = 50
let queued = new Map<string, TransferEvent>()
let timer: number | undefined

function flush(): void {
  timer = undefined
  const events = queued
  queued = new Map()
  const state = useTransfers.getState()
  const byId = { ...state.byId }
  const speeds = { ...state.speeds }
  const added: string[] = []
  const now = Date.now()
  for (const e of events.values()) {
    if (!byId[e.id]) added.push(e.id)
    byId[e.id] = e
    if (e.status === 'running') speeds[e.id] = addSample(speeds[e.id] ?? [], { at: now, bytes: e.bytes })
    else delete speeds[e.id]
  }
  useTransfers.setState({ byId, speeds, order: added.length > 0 ? [...state.order, ...added] : state.order })
  for (const e of events.values()) if (FINISHED.has(e.status)) for (const fn of finishedListeners) fn(e)
}

/** Shows everything the main process has reported so far */
export function flushTransfers(): void {
  if (timer === undefined) return
  window.clearTimeout(timer)
  flush()
}

api.sftp.onTransfer((e) => {
  queued.set(e.id, e)
  timer ??= window.setTimeout(flush, FLUSH_MS)
})
