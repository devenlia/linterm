import { create } from 'zustand'
import type { VaultStatus } from '@shared/api'
import type { MasterPasswordPromptEvent, MasterPasswordResponse } from '@shared/types'
import { api } from '@/lib/util'

/** Dialogs opened from the settings */
export type VaultForm = 'setup' | 'change'

interface VaultStore {
  status: VaultStatus | null
  /** Requests from the main process, shown one after another */
  prompts: MasterPasswordPromptEvent[]
  form: VaultForm | null
  refresh(): Promise<void>
  answer(requestId: string, response: MasterPasswordResponse): void
  openForm(form: VaultForm | null): void
}

export const useVault = create<VaultStore>((set, get) => ({
  status: null,
  prompts: [],
  form: null,
  async refresh() {
    set({ status: await api.vault.status() })
  },
  answer(requestId, response) {
    api.vault.respondPrompt(requestId, response)
    set({ prompts: get().prompts.filter((p) => p.requestId !== requestId) })
  },
  openForm: (form) => set({ form })
}))

api.vault.onPrompt((e) => useVault.setState((s) => ({ prompts: [...s.prompts, e] })))
api.vault.onChanged(() => void useVault.getState().refresh())
