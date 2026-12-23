import { Files, Loader2, X } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { rdpAttach, rdpDetach, rdpFiles } from '@/lib/rdp'
import { dismissRemoteFiles, saveRemoteFiles, useRemoteFiles } from '@/lib/rdpFiles'
import { cn, rdpTabColor } from '@/lib/util'
import { useSettings } from '@/stores/settings'
import { connOfTerm, useConnColor, useTabs } from '@/stores/tabs'
import { Button } from '../ui'
import { DesktopOverlay } from './DesktopOverlay'
import { TabHeader } from './TabHeader'
import { t } from '@shared/i18n'

/** Remotedesktop im Tab. Die Sitzung selbst lebt außerhalb von React (siehe lib/rdp). */
export function RdpPane({ termId, dimmed, tabLine }: { termId: string; dimmed: boolean; tabLine: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const conn = useTabs((s) => connOfTerm(termId, s))
  // Continues the color of the tab
  const line = tabLine && !!conn
  const color = useConnColor(conn)
  const dark = useSettings((s) => s.dark)
  const remote = useRemoteFiles((s) => s.byTerm[termId])

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    rdpAttach(termId, el)
    return () => rdpDetach(termId, el)
  }, [termId])

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-[#111113]"
      data-testid={`pane-${termId}`}
      onMouseDown={() => useTabs.getState().activate(termId)}
    >
      {line && <div className="absolute inset-x-0 top-0 h-[3px]" style={{ background: rdpTabColor(color, dark) }} data-testid="rdp-tab-line" />}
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

      <DesktopOverlay termId={termId} conn={conn} testId="rdp" endText={t('RDP session ended.')} className={cn(line && 'top-[3px]')} />
      <TabHeader termId={termId} />
    </div>
  )
}
