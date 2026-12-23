import { create } from 'zustand'
import { NO_POLICY, type PolicyFeature, type PolicyState } from '@shared/policy'
import { api } from '@/lib/util'
import { useSettings } from './settings'

/** Restrictions set by an administrator. The main process enforces them; here they only turn off controls. */
export const usePolicy = create<PolicyState & { load(): Promise<void> }>((set) => ({
  ...NO_POLICY,

  async load() {
    api.policy.onChanged((state) => {
      set({ maxAutoLockMinutes: undefined, ...state })
      void useSettings.getState().load()
    })
    set(await api.policy.state())
  }
}))

export function useBlocked(feature: PolicyFeature): boolean {
  return usePolicy((s) => s.blocked.includes(feature))
}

export function isBlocked(feature: PolicyFeature): boolean {
  return usePolicy.getState().blocked.includes(feature)
}
