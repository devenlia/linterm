import { Loader2, MonitorX, RotateCw, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/util'
import { getSession } from '@/stores/sessions'
import { useTabs, type Conn } from '@/stores/tabs'
import { Button } from '../ui'
import { t } from '@shared/i18n'

/** Covers a remote screen that is not connected: progress, or why it ended and how to go on */
export function DesktopOverlay({ termId, conn, testId, endText, className }: { termId: string; conn: Conn | undefined; testId: string; endText: string; className?: string }) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const status = conn?.status
  const host = conn ? getSession(conn.sessionId)?.config.host : undefined
  // Tabs opened again at startup wait for the user to connect
  const waiting = status === 'idle' && !!conn?.message
  const ended = status === 'error' || status === 'closed' || waiting

  // Bei Ende/Fehler: Hinweis fokussieren, damit Enter/Esc sofort wirken
  useEffect(() => {
    if (ended) overlayRef.current?.focus()
  }, [ended])

  if (status === 'ready') return null
  const reconnect = (): void => void useTabs.getState().reconnect(termId)
  const close = (): void => void useTabs.getState().closeTab(termId)

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      data-testid={`${testId}-overlay`}
      onKeyDown={(e) => {
        if (!ended) return
        if (e.key === 'Enter') reconnect()
        if (e.key === 'Escape') close()
      }}
      className={cn('absolute inset-0 z-20 flex items-center justify-center bg-content/95 p-6 outline-none', className)}
    >
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        {ended ? (
          <MonitorX size={34} className={cn(status === 'error' ? 'text-danger' : 'text-fg-3')} />
        ) : (
          <Loader2 size={30} className="animate-spin text-accent" />
        )}
        <div className="text-[13px] font-medium" data-testid={`${testId}-message`}>
          {ended ? (conn?.message ?? endText) : t('Connecting to {target} …', { target: host ?? t('the server') })}
        </div>
        {ended && (
          <div className="flex gap-2">
            <Button variant="primary" onClick={reconnect} data-testid={`${testId}-reconnect`}>
              <RotateCw size={13} /> {waiting ? t('Connect') : t('Reconnect')}
            </Button>
            <Button onClick={close}>
              <X size={13} /> {t('Close tab')}
            </Button>
          </div>
        )}
        {ended && <div className="text-xs text-fg-3">{waiting ? t('Enter: connect · Esc: close tab') : t('Enter: reconnect · Esc: close tab')}</div>}
      </div>
    </div>
  )
}
