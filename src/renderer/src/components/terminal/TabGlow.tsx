import type { CSSProperties } from 'react'
import { isDarkTheme, resolveTerminalTheme } from '@/lib/terminalThemes'
import { tabColor, tabEdgeColor } from '@/lib/util'
import { useSettings } from '@/stores/settings'
import { useTabHeaders } from '@/stores/tabHeaders'
import { connOfTerm, useConnColor, useTabs } from '@/stores/tabs'

/** The color of the active tab runs out in the terminal just below it. A header covers it and continues the color itself. */
export function TabGlow({ termId }: { termId: string }) {
  const color = useConnColor(useTabs((s) => connOfTerm(termId, s)))
  const terminalTheme = useSettings((s) => s.settings.terminalTheme)
  const appDark = useSettings((s) => s.dark)
  const flow = useTabHeaders((s) => s.flow[termId] ?? 0)
  if (flow === 1) return null
  const theme = resolveTerminalTheme(terminalTheme, appDark)
  const dark = isDarkTheme(theme)
  const glow = tabEdgeColor(tabColor(color, 'active', theme.background, dark), theme.background, flow)
  return <div className="tab-glow" data-testid="tab-glow" data-dark={dark || undefined} style={{ '--glow': glow } as CSSProperties} aria-hidden />
}
