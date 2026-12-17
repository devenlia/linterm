import { Minimize2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { exitFullscreen, fullScreenShortcut } from '@/lib/fullscreen'
import { cn } from '@/lib/util'
import { activeConn, termTitle, useTabs } from '@/stores/tabs'
import { Button, StatusDot } from './ui'
import { t } from '@shared/i18n'

/** How long the bar stays after entering full screen and after the pointer left it */
const SHOW_ON_ENTER_MS = 2500
const HIDE_DELAY_MS = 600

/**
 * Bar at the top of the screen in full screen: shown briefly when full screen starts and whenever the
 * pointer touches the top edge of the screen. Escape is not used to leave full screen because terminal
 * programs and remote desktops need it.
 */
export function FullscreenBar() {
  const [visible, setVisible] = useState(true)
  const [hint, setHint] = useState(true)
  const hideTimer = useRef<number | undefined>(undefined)
  const conn = useTabs((s) => activeConn(s))
  const title = useTabs((s) => {
    const id = s.activeGroupId ? s.groups[s.activeGroupId]?.active : undefined
    return id && s.terms[id] ? termTitle(id, s) : ''
  })

  const hideLater = (ms: number): void => {
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      setVisible(false)
      setHint(false)
    }, ms)
  }

  useEffect(() => {
    hideLater(SHOW_ON_ENTER_MS)
    // Capture phase: remote desktops and terminals handle the pointer themselves
    const onMove = (e: PointerEvent): void => {
      if (e.clientY > 1) return
      window.clearTimeout(hideTimer.current)
      setVisible(true)
    }
    window.addEventListener('pointermove', onMove, true)
    return () => {
      window.removeEventListener('pointermove', onMove, true)
      window.clearTimeout(hideTimer.current)
    }
  }, [])

  return (
    <div
      role="toolbar"
      aria-label={t('Full screen')}
      data-testid="fullscreen-bar"
      data-visible={visible ? 'true' : 'false'}
      onPointerEnter={() => window.clearTimeout(hideTimer.current)}
      onPointerLeave={() => hideLater(HIDE_DELAY_MS)}
      className={cn(
        'fixed top-0 left-1/2 z-40 flex max-w-[min(640px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-b-xl bg-elevated/95 py-1.5 pr-1.5 pl-3.5 text-[13px] text-fg shadow-[var(--shadow-pop)] backdrop-blur-xl transition-transform duration-150',
        !visible && '-translate-y-full'
      )}
    >
      {title && (
        <span className="flex min-w-0 items-center gap-2">
          <StatusDot status={conn?.status} />
          <span className="truncate font-medium">{title}</span>
        </span>
      )}
      {hint && (
        <span className="shrink-0 text-xs text-fg-3" data-testid="fullscreen-hint">
          {t('Press {key} to exit full screen.', { key: fullScreenShortcut() })}
        </span>
      )}
      <Button size="sm" onClick={() => void exitFullscreen()} data-testid="fullscreen-exit">
        <Minimize2 size={12} /> {t('Exit full screen')}
      </Button>
    </div>
  )
}
