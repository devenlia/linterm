import { tabsToRestore } from '@shared/workspace'
import { useSettings } from '@/stores/settings'
import { canRestore, snapshotTabs, useTabs } from '@/stores/tabs'
import { useWorkspace } from '@/stores/workspace'

const SAVE_DELAY_MS = 500

/**
 * Opens the tabs of the last start (depending on the setting) and from then on saves the open tabs
 * whenever they change. With the setting off nothing is saved.
 */
export function startTabRestore(): void {
  const { data } = useWorkspace.getState()
  const saved = tabsToRestore(data.tabs, useSettings.getState().settings.restoreTabs, canRestore)
  if (saved && !useTabs.getState().layout) useTabs.getState().restore(saved)

  let timer: number | undefined
  let last = JSON.stringify(data.tabs)
  const saveNow = (): void => {
    window.clearTimeout(timer)
    timer = undefined
    const tabs = useSettings.getState().settings.restoreTabs === 'off' ? null : snapshotTabs()
    const text = JSON.stringify(tabs)
    if (text === last) return
    last = text
    useWorkspace.getState().save({ tabs })
  }
  const saveSoon = (): void => {
    timer ??= window.setTimeout(saveNow, SAVE_DELAY_MS)
  }
  useTabs.subscribe((s, prev) => {
    if (s.layout !== prev.layout || s.groups !== prev.groups || s.terms !== prev.terms || s.activeGroupId !== prev.activeGroupId) saveSoon()
  })
  useSettings.subscribe((s, prev) => {
    if (s.settings.restoreTabs !== prev.settings.restoreTabs) saveSoon()
  })
  window.addEventListener('beforeunload', saveNow)
  saveSoon()
}
