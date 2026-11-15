import { Loader2, MonitorX, RotateCw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { rdpAttach, rdpCtrlAltDel, rdpDetach } from '@/lib/rdp'
import { cn } from '@/lib/util'
import { getSession } from '@/stores/sessions'
import { connOfTerm, useTabs } from '@/stores/tabs'
import { Button } from '../ui'
import { t } from '@shared/i18n'

/** Remotedesktop im Tab. Die Sitzung selbst lebt außerhalb von React (siehe lib/rdp). */
export function RdpPane({ termId, dimmed }: { termId: string; dimmed: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const conn = useTabs((s) => connOfTerm(termId, s))
  const overlayRef = useRef<HTMLDivElement>(null)
  const status = conn?.status
  const host = conn ? getSession(conn.sessionId)?.config.host : undefined
  const ended = status === 'error' || status === 'closed'

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    rdpAttach(termId, el)
    return () => rdpDetach(termId, el)
  }, [termId])

  // Bei Ende/Fehler: Hinweis fokussieren, damit Enter/Esc sofort wirken
  useEffect(() => {
    if (ended) overlayRef.current?.focus()
  }, [ended])

  const reconnect = (): void => useTabs.getState().reconnect(termId)
  const close = (): void => void useTabs.getState().closeTab(termId)

  return (
    <div
      className="group/rdp relative h-full w-full overflow-hidden bg-[#111113]"
      data-testid={`pane-${termId}`}
      onMouseDown={() => useTabs.getState().activate(termId)}
    >
      <div ref={hostRef} className="absolute inset-0" />
      {dimmed && <div className="pointer-events-none absolute inset-0 bg-black/[0.12]" />}

      {status === 'ready' && (
        <button
          type="button"
          onClick={() => rdpCtrlAltDel(termId)}
          className="absolute top-2 right-3 z-10 rounded-md bg-elevated/90 px-2 py-1 text-[11px] font-medium text-fg-2 opacity-0 shadow-[var(--shadow-pop)] backdrop-blur transition-opacity group-hover/rdp:opacity-100 hover:text-fg"
          title={t('Send Ctrl+Alt+Del to the remote computer')}
          data-testid="rdp-cad"
        >
          {t('Ctrl+Alt+Del')}
        </button>
      )}

      {status !== 'ready' && (
        <div
          ref={overlayRef}
          tabIndex={-1}
          data-testid="rdp-overlay"
          onKeyDown={(e) => {
            if (!ended) return
            if (e.key === 'Enter') reconnect()
            if (e.key === 'Escape') close()
          }}
          className="absolute inset-0 z-20 flex items-center justify-center bg-content/95 p-6 outline-none"
        >
          <div className="flex max-w-md flex-col items-center gap-3 text-center">
            {ended ? (
              <MonitorX size={34} className={cn(status === 'error' ? 'text-danger' : 'text-fg-3')} />
            ) : (
              <Loader2 size={30} className="animate-spin text-accent" />
            )}
            <div className="text-[13px] font-medium" data-testid="rdp-message">
              {ended ? (conn?.message ?? t('RDP session ended.')) : t('Connecting to {target} …', { target: host ?? t('the server') })}
            </div>
            {ended && (
              <div className="flex gap-2">
                <Button variant="primary" onClick={reconnect} data-testid="rdp-reconnect">
                  <RotateCw size={13} /> {t('Reconnect')}
                </Button>
                <Button onClick={close}>
                  <X size={13} /> {t('Close tab')}
                </Button>
              </div>
            )}
            {ended && <div className="text-xs text-fg-3">{t('Enter: reconnect · Esc: close tab')}</div>}
          </div>
        </div>
      )}
    </div>
  )
}
