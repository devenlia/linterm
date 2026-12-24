import { ChevronRight, Info, Loader2, RotateCw, TriangleAlert, Unplug, X } from 'lucide-react'
import { useId, useState, type MouseEvent } from 'react'
import { localeTag, t } from '@shared/i18n'
import type { TabNotice } from '@shared/tabNotice'
import { cn } from '@/lib/util'
import { useTabNotices } from '@/stores/tabNotices'
import { cancelConnecting, connOfTerm, retryConnection, useTabs, type Conn } from '@/stores/tabs'
import { Button } from '../ui'

/** The terminal keeps the keyboard focus, so that Enter and Esc work after a click as well */
const keepFocus = (e: MouseEvent): void => e.preventDefault()

const timeOf = (ms: number): string => new Date(ms).toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit' })

function noticeTitle({ kind, retrying }: TabNotice, conn: Conn | undefined): string {
  const command = conn?.kind === 'command'
  if (retrying) return command ? t('Starting …') : t('Connecting …')
  if (kind === 'lost') return t('Connection lost')
  if (kind === 'cancelled') return t('Cancelled')
  return command ? t('Start failed') : t('Connection failed')
}

function attemptsText({ attempts, at, retrying }: TabNotice): string | null {
  if (retrying) return attempts > 0 ? t('Attempt {number}', { number: attempts + 1 }) : null
  return attempts > 1 ? t('{count} attempts, the last one at {time}', { count: attempts, time: timeOf(at) }) : null
}

/** Below the name of the session, in the place of the login */
export function NoticeDetails({ termId, notice }: { termId: string; notice: TabNotice }) {
  const conn = useTabs((s) => connOfTerm(termId, s))
  const [tipsOpen, setTipsOpen] = useState(false)
  const { retrying, kind, text } = notice
  const attempts = attemptsText(notice)
  return (
    <div data-testid="tab-notice" data-kind={retrying ? 'retrying' : kind} role={retrying ? 'status' : 'alert'} className="flex gap-2.5">
      <NoticeIcon notice={notice} />
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-5 font-semibold">{noticeTitle(notice, conn)}</div>
        {!retrying && text && <div className="mt-1 text-[13px] leading-5 break-words whitespace-pre-line text-fg-2">{text}</div>}
        {attempts && <div className="mt-1 text-xs text-fg-3">{attempts}</div>}
        {!retrying && <Tips tips={notice.tips} open={tipsOpen} onToggle={() => setTipsOpen((v) => !v)} className="mt-2" />}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <NoticeActions termId={termId} notice={notice} conn={conn} />
        </div>
      </div>
    </div>
  )
}

/** Below the output of a terminal whose connection ended */
export function NoticeBar({ termId, dark }: { termId: string; dark: boolean }) {
  const notice = useTabNotices((s) => s[termId])
  const conn = useTabs((s) => connOfTerm(termId, s))
  const [tipsOpen, setTipsOpen] = useState(false)
  if (notice?.place !== 'bar') return null
  const { retrying, kind, text } = notice
  const details = [...(!retrying && text ? [text] : []), attemptsText(notice) ?? (retrying ? null : timeOf(notice.at))].filter(Boolean).join(' · ')
  return (
    <div data-theme={dark ? 'dark' : 'light'} className="shrink-0 px-3 pt-1 pb-3 text-fg" onContextMenu={(e) => e.stopPropagation()}>
      <div
        data-testid="tab-notice"
        data-kind={retrying ? 'retrying' : kind}
        role={retrying ? 'status' : 'alert'}
        className={cn(
          'animate-fade rounded-xl border px-3.5 py-2',
          retrying || kind === 'cancelled'
            ? 'border-line-strong'
            : 'border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)]'
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <NoticeIcon notice={notice} />
          <div className="min-w-[180px] flex-1 text-[13px] leading-5 break-words">
            <span className="font-semibold">{noticeTitle(notice, conn)}</span>
            {details && <span className="text-fg-2"> · {details}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <NoticeActions termId={termId} notice={notice} conn={conn} />
          </div>
        </div>
        {!retrying && <Tips tips={notice.tips} open={tipsOpen} onToggle={() => setTipsOpen((v) => !v)} className="mt-1 pl-[29px]" />}
      </div>
    </div>
  )
}

function NoticeIcon({ notice: { kind, retrying } }: { notice: TabNotice }) {
  if (retrying) return <Loader2 size={17} className="mt-px shrink-0 animate-spin text-fg-2" />
  if (kind === 'cancelled') return <Info size={17} className="mt-px shrink-0 text-fg-3" />
  const Icon = kind === 'lost' ? Unplug : TriangleAlert
  return <Icon size={17} className="mt-px shrink-0 text-danger" />
}

function Tips({ tips, open, onToggle, className }: { tips: readonly string[]; open: boolean; onToggle: () => void; className: string }) {
  const id = useId()
  if (tips.length === 0) return null
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onMouseDown={keepFocus}
        onClick={onToggle}
        data-testid="notice-tips"
        className="-ml-1 flex items-center gap-1 rounded px-1 text-xs leading-5 text-fg-2 transition-colors hover:text-fg"
      >
        <ChevronRight size={13} className={cn('transition-transform', open && 'rotate-90')} /> {t('Troubleshooting')}
      </button>
      {open && (
        <ul id={id} className="animate-fade mt-1 flex list-disc flex-col gap-1 pl-5 text-[13px] leading-5 break-words text-fg-2">
          {tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function NoticeActions({ termId, notice: { kind, place, retrying }, conn }: { termId: string; notice: TabNotice; conn: Conn | undefined }) {
  const size = place === 'header' ? 'h-9' : ''
  if (retrying) {
    // The confirmation of a command is a dialog of its own, and its start cannot be cancelled
    if (conn?.kind === 'command') return null
    return (
      <Button className={size} onMouseDown={keepFocus} onClick={() => cancelConnecting(termId)} data-testid="notice-cancel">
        {t('Cancel')} <Key>Esc</Key>
      </Button>
    )
  }
  const label = kind === 'failed' ? t('Try again') : kind === 'lost' ? t('Reconnect') : conn?.kind === 'command' ? t('Start') : t('Connect')
  return (
    <>
      <Button variant="primary" className={size} onMouseDown={keepFocus} onClick={() => retryConnection(termId)} data-testid="notice-retry">
        <RotateCw size={13} /> {label} <Key>Enter</Key>
      </Button>
      <Button variant={place === 'header' ? 'secondary' : 'ghost'} className={size} onMouseDown={keepFocus} onClick={() => void useTabs.getState().closeTab(termId)} data-testid="notice-close">
        <X size={13} /> {t('Close tab')} <Key>Esc</Key>
      </Button>
    </>
  )
}

function Key({ children }: { children: string }) {
  return <kbd className="ml-1 rounded border border-current px-1.5 font-sans text-[11px] leading-4 opacity-60">{children}</kbd>
}
