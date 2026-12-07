import { create } from 'zustand'
import type { LocalShell } from '@shared/shells'
import { api } from '@/lib/util'

interface LocalShellsState {
  /** Shells installed on this computer; empty until loaded */
  shells: LocalShell[]
  loaded: boolean
  /** Ask the main process again (it caches the result for a short time) */
  refresh(): Promise<void>
}

export const useLocalShells = create<LocalShellsState>((set) => ({
  shells: [],
  loaded: false,
  async refresh() {
    try {
      set({ shells: await api.local.shells(), loaded: true })
    } catch (err) {
      // The list only adds choices: without it the default shell is still available
      console.error('Local shells could not be detected', err)
      set({ loaded: true })
    }
  }
}))

/** Display name of a shell ID; undefined for the default shell or a shell that is not (or no longer) installed. */
export function shellLabel(id: string): string | undefined {
  return id ? useLocalShells.getState().shells.find((s) => s.id === id)?.label : undefined
}
