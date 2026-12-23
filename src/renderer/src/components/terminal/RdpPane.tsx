import { Files, Loader2, MonitorX, RotateCw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { rdpAttach, rdpDetach, rdpFiles } from '@/lib/rdp'
import { dismissRemoteFiles, saveRemoteFiles, useRemoteFiles } from '@/lib/rdpFiles'
import { cn, rdpTabColor } from '@/lib/util'
import { getSession } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { connOfTerm, useTabs } from '@/stores/tabs'
import { Button } from '../ui'
import { LoginForm } from './LoginForm'
import { t } from '@shared/i18n'

/** Remotedesktop im Tab. Die Sitzung selbst lebt außerhalb von React (siehe lib/rdp). */
export function RdpPane({ termId, dimmed, tabLine }: { termId: string; dimmed: boolean; tabLine: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const conn = useTabs((s) => connOfTerm(termId, s))
  // Continues the color of the tab; without a session color the tab has none either
  const line = tabLine && !!conn && conn.color !== 'none'
  const dark = useSettings((s) => s.dark)
  const overlayRef = useRef<HTMLDivElement>(null)
  const status = conn?.status
  const host = conn ? getSession(conn.sessionId)?.config.host : undefined
  // Tabs opened again at startup wait for the user to connect
  const waiting = status === 'idle' && !!conn?.message
  const ended = status === 'error' || status === 'closed' || waiting
  const remote = useRemoteFiles((s) => s.byTerm[termId])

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

  const reconnect = (): void => void useTabs.getState().reconnect(termId)
  const close = (): void => void useTabs.getState().closeTab(termId)

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-[#111113]"
      data-testid={`pane-${termId}`}
      onMouseDown={() => useTabs.getState().activate(termId)}
    >
      {line && <div className="absolute inset-x-0 top-0 h-[3px]" style={{ background: rdpTabColor(conn.color, dark) }} data-testid="rdp-tab-line" />}
      <div ref={hostRef} className={cn('absolute inset-0', line && 'top-[3px]')} />
      {dimmed && <div className="pointer-events-none absolute inset-0 bg-black/[0.12]" />}

      {remote && (
        <div
          data-testid="rdp-remote-files"
          role="status"
          className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2.5 rounded-xl bg-elevated/95 py-2 pr-2 pl-3 text-[13px] shadow-[var(--shadow-pop)] backdrop-blur-xl"
        >
          {remote.saving ? <Loader2 size={15} className="shrink-0 animate-spin text-accent" /> : <Files size={15} className="shrink-0 text-accent" />}
          <span className="min-w-0 truncate">
            {remote.saving
              ? t('Saving file {done} of {total} …', { done: Math.min(remote.saving.done + 1, remote.saving.total), total: remote.saving.total })
              : remote.count === 1
                ? t('1 item was copied on the remote computer.')
                : t('{count} items were copied on the remote computer.', { count: remote.count })}
          </span>
          {!remote.saving && (
            <>
              <Button
                size="sm"
                data-testid="rdp-save-files"
                onClick={() => {
                  const files = rdpFiles(termId)
                  if (files) void saveRemoteFiles(termId, files.provider)
                }}
              >
                {t('Save to folder …')}
              </Button>
              <button type="button" aria-label={t('Close')} className="shrink-0 rounded p-0.5 text-fg-3 hover:text-fg" onClick={() => dismissRemoteFiles(termId)}>
                <X size={13} />
              </button>
            </>
          )}
        </div>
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
          className={cn('absolute inset-0 z-20 flex items-center justify-center bg-content/95 p-6 outline-none', line && 'top-[3px]')}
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
      )}
      <LoginForm termId={termId} />
    </div>
  )
}
