import { create } from 'zustand'
import { useMemo } from 'react'
import {
  applySharedOp,
  parseSharedId,
  prefixTree,
  sharedRootFolder,
  unprefixTree,
  type SharedOp,
  type SharedSourceView
} from '@shared/sharedSessions'
import type { TreeNode } from '@shared/types'
import { t } from '@shared/i18n'
import { api } from '@/lib/util'
import { toast } from './toasts'

interface SharedState {
  views: SharedSourceView[]
  load(): Promise<void>
  /** Applies a change to a shared file: shown at once, then written by the main process */
  apply(sourceId: string, op: SharedOp): Promise<boolean>
}

/** Changes sent to the main process that have not been answered yet */
const pending = new Set<Promise<unknown>>()

/** Waits until all changes to shared files have been handled by the main process (e.g. before connecting) */
export function whenSharedApplied(): Promise<void> {
  return Promise.allSettled([...pending]).then(() => undefined)
}

export const useShared = create<SharedState>((set, get) => ({
  views: [],

  async load() {
    api.shared.onChanged((views) => set({ views }))
    try {
      set({ views: await api.shared.list() })
    } catch (err) {
      toast.error(t('Shared sessions could not be loaded'), String(err))
    }
  },

  async apply(sourceId, op) {
    const view = get().views.find((v) => v.id === sourceId)
    if (!view?.writable) {
      toast.error(t('Shared sessions could not be changed'), t('You do not have permission to change this shared session file.'))
      return false
    }
    // Optimistic update; the main process sends the state of the file afterwards in any case
    const local = applySharedOp(unprefixTree(sourceId, view.tree), op)
    if (local.ok) set({ views: get().views.map((v) => (v.id === sourceId ? { ...v, tree: prefixTree(sourceId, local.tree) } : v)) })
    // The main process connects with the session as stored there, so connecting waits for this (see whenSaved)
    const request = api.shared.apply(sourceId, op)
    pending.add(request)
    try {
      const r = await request
      if (!r.ok) toast.error(r.conflict ? t('Change not saved') : t('Shared sessions could not be changed'), r.error)
      return r.ok
    } catch (err) {
      toast.error(t('Shared sessions could not be changed'), String(err))
      return false
    } finally {
      pending.delete(request)
    }
  }
}))

/** Top-level folders of the shared files, as shown below the personal sessions */
export function sharedRoots(views: readonly SharedSourceView[]): TreeNode[] {
  return views.map(sharedRootFolder)
}

/** View of the shared file that contains this ID (also for the top-level folder itself) */
export function sharedViewFor(id: string | null | undefined): SharedSourceView | undefined {
  const ref = id ? parseSharedId(id) : null
  return ref ? useShared.getState().views.find((v) => v.id === ref.sourceId) : undefined
}

/** Is this node part of a shared file that the user may not change? */
export function isReadOnlyShared(id: string | null | undefined): boolean {
  const view = sharedViewFor(id)
  return !!view && !view.writable
}

/** Personal sessions followed by the shared files */
export function useCombinedTree(personal: TreeNode[]): TreeNode[] {
  const views = useShared((s) => s.views)
  return useMemo(() => (views.length ? [...personal, ...sharedRoots(views)] : personal), [personal, views])
}

export function combinedTree(personal: readonly TreeNode[]): TreeNode[] {
  const views = useShared.getState().views
  return views.length ? [...personal, ...sharedRoots(views)] : [...personal]
}
