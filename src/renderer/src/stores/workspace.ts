import { create } from 'zustand'
import { DEFAULT_WORKSPACE_FILE, type WorkspaceFile } from '@shared/workspace'
import { api } from '@/lib/util'
import { logger } from '@/lib/log'

const log = logger('workspace')

interface WorkspaceState {
  data: WorkspaceFile
  loaded: boolean
  load(): Promise<void>
  /** Saved right away, so that a change made just before the window closes still arrives */
  save(patch: Partial<Omit<WorkspaceFile, 'version'>>): void
}

/** Open tabs and recently used sessions, kept for the next start */
export const useWorkspace = create<WorkspaceState>((set, get) => ({
  data: DEFAULT_WORKSPACE_FILE,
  loaded: false,

  async load() {
    try {
      set({ data: await api.workspace.load() })
    } finally {
      set({ loaded: true })
    }
  },

  save(patch) {
    const data = { ...get().data, ...patch }
    set({ data })
    if (!get().loaded) return
    // Only a convenience: a failure is logged and does not interrupt the user
    api.workspace.save(data).then(
      (r) => {
        if (!r.ok) log.warn('The open tabs could not be saved', { error: r.error })
      },
      (err: unknown) => log.warn('The open tabs could not be saved', { error: String(err) })
    )
  }
}))
