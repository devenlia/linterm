import { create } from 'zustand'
import { useFullscreen } from './fullscreen'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'

interface TopBar {
  /** Area of the top bar for tabs; the groups at the top edge show their tab bar there (see GroupView) */
  area: HTMLElement | null
  /** Where the group at the top right starts in the window: its tabs share the space with the buttons of the top bar */
  lastGroupLeft: number
}

export const useTopBar = create<TopBar>(() => ({ area: null, lastGroupLeft: 0 }))

export const setTopBarArea = (area: HTMLElement | null): void => useTopBar.setState({ area })

/** Whether the top bar shows the tabs: set so, a session is open, and the top bar is not hidden by full screen */
export function useTabsInTopBar(): boolean {
  const chosen = useSettings((s) => s.settings.tabPosition === 'top')
  const open = useTabs((s) => s.layout !== null)
  const fullscreen = useFullscreen((s) => s.on)
  return chosen && open && !fullscreen
}
