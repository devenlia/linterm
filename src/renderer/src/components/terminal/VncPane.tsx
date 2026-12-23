import { useLayoutEffect, useRef } from 'react'
import { cn, rdpTabColor } from '@/lib/util'
import { vncAttach, vncDetach } from '@/lib/vnc'
import { useSettings } from '@/stores/settings'
import { connOfTerm, useConnColor, useTabs } from '@/stores/tabs'
import { DesktopOverlay } from './DesktopOverlay'
import { TabHeader } from './TabHeader'
import { t } from '@shared/i18n'

/** VNC screen in a tab. The connection itself lives outside of React (see lib/vnc). */
export function VncPane({ termId, dimmed, tabLine }: { termId: string; dimmed: boolean; tabLine: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const conn = useTabs((s) => connOfTerm(termId, s))
  // Continues the color of the tab
  const line = tabLine && !!conn
  const color = useConnColor(conn)
  const dark = useSettings((s) => s.dark)

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    vncAttach(termId, el)
    return () => vncDetach(termId, el)
  }, [termId])

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#111113]" data-testid={`pane-${termId}`} onMouseDown={() => useTabs.getState().activate(termId)}>
      {line && <div className="absolute inset-x-0 top-0 h-[3px]" style={{ background: rdpTabColor(color, dark) }} />}
      <div ref={hostRef} className={cn('absolute inset-0', line && 'top-[3px]')} />
      {dimmed && <div className="pointer-events-none absolute inset-0 bg-black/[0.12]" />}
      <DesktopOverlay termId={termId} conn={conn} testId="vnc" endText={t('VNC session ended.')} className={cn(line && 'top-[3px]')} />
      <TabHeader termId={termId} />
    </div>
  )
}
