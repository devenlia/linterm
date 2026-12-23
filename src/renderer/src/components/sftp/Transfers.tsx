import { CheckCircle2, ChevronDown, ChevronUp, Download, ListX, Pause, Play, RotateCw, Upload, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { speedOf } from '@shared/files'
import { t } from '@shared/i18n'
import type { TransferEvent, TransferStatus } from '@shared/types'
import { api, cn, formatBytes, formatDuration } from '@/lib/util'
import { useTransfers } from '@/stores/transfers'

/** More rows would only slow the view down */
const ROWS_MAX = 200

/** Transfers of a connection: what runs comes first, what is finished last (newest first) */
function useConnTransfers(connId: string): TransferEvent[] {
  const items = useTransfers(useShallow((s) => s.order.flatMap((id) => (s.byId[id]?.connId === connId ? [s.byId[id]] : []))))
  const rank: Record<TransferStatus, number> = { running: 0, paused: 1, error: 2, waiting: 3, cancelled: 4, done: 4 }
  return items
    .map((tr, i) => ({ tr, i }))
    .sort((a, b) => rank[a.tr.status] - rank[b.tr.status] || (rank[a.tr.status] === 4 ? b.i - a.i : a.i - b.i))
    .map(({ tr }) => tr)
}

const percent = (tr: TransferEvent): number => (tr.status === 'done' ? 100 : tr.total > 0 ? Math.min(100, Math.round((tr.bytes / tr.total) * 100)) : 0)

const isOpen = (tr: TransferEvent): boolean => tr.status === 'running' || tr.status === 'waiting' || tr.status === 'paused'

/** "62 % · 11 MB/s · 3 s left", for folders with the number of files */
function progressText(tr: TransferEvent, speed: number | null): string {
  switch (tr.status) {
    case 'waiting':
      return t('Waiting')
    case 'paused':
      return t('Paused at {percent} %', { percent: percent(tr) })
    case 'done':
      return `${t('Done')} · ${formatBytes(tr.total)}`
    case 'cancelled':
      return t('Cancelled')
    case 'error':
      return tr.message ?? t('Error')
  }
  const parts = [tr.filesTotal > 1 ? t('{done} of {total} files', { done: tr.filesDone, total: tr.filesTotal }) : `${percent(tr)} %`]
  if (speed !== null) {
    parts.push(`${formatBytes(speed)}/s`)
    if (speed > 0 && tr.total > tr.bytes) parts.push(t('{time} left', { time: formatDuration((tr.total - tr.bytes) / speed) }))
  }
  return parts.join(' · ')
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
    >
      {children}
    </button>
  )
}

function TransferButtons({ tr }: { tr: TransferEvent }) {
  return (
    <>
      {tr.status === 'running' && (
        <RowButton label={t('Pause')} onClick={() => api.sftp.pauseTransfer(tr.id)}>
          <Pause size={12} />
        </RowButton>
      )}
      {tr.status === 'paused' && (
        <RowButton label={t('Continue')} onClick={() => api.sftp.resumeTransfer(tr.id)}>
          <Play size={12} />
        </RowButton>
      )}
      {(tr.status === 'error' || tr.status === 'cancelled') && (
        <RowButton label={t('Try again')} onClick={() => api.sftp.resumeTransfer(tr.id)}>
          <RotateCw size={12} />
        </RowButton>
      )}
      {isOpen(tr) ? (
        <RowButton label={t('Cancel')} onClick={() => api.sftp.cancelTransfer(tr.id)}>
          <X size={12} />
        </RowButton>
      ) : (
        <RowButton label={t('Remove from the list')} onClick={() => useTransfers.getState().remove([tr.id])}>
          <X size={12} />
        </RowButton>
      )}
    </>
  )
}

function Bar({ tr }: { tr: TransferEvent }) {
  return (
    <div className="h-1 overflow-hidden rounded-full bg-active" role="progressbar" aria-valuenow={percent(tr)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className={cn('h-full rounded-full transition-[width] duration-150', tr.status === 'error' ? 'bg-danger' : tr.status === 'running' || tr.status === 'done' ? 'bg-accent' : 'bg-fg-3')}
        style={{ width: `${tr.status === 'error' ? 100 : percent(tr)}%` }}
      />
    </div>
  )
}

const DirectionIcon = ({ tr }: { tr: TransferEvent }): ReactNode => {
  const Icon = tr.direction === 'upload' ? Upload : Download
  return <Icon size={13} className={cn('shrink-0', tr.status === 'error' ? 'text-danger' : tr.status === 'running' ? 'text-accent' : 'text-fg-3')} />
}

const nameOf = (tr: TransferEvent): string => (tr.filesTotal > 1 ? t('{name} ({count} files)', { name: tr.name, count: tr.filesTotal }) : tr.name)

function MoreRows({ count }: { count: number }) {
  return count > 0 ? <div className="px-3.5 py-1.5 text-xs text-fg-3">{t('{count} more transfers', { count })}</div> : null
}

function TransferRow({ tr }: { tr: TransferEvent }) {
  const speed = useTransfers((s) => speedOf(s.speeds[tr.id] ?? []))
  return (
    <div className="px-3 py-1.5" data-testid={`transfer-${tr.name}`} data-status={tr.status}>
      <div className="flex items-center gap-2">
        {tr.status === 'done' ? <CheckCircle2 size={13} className="shrink-0 text-success" /> : <DirectionIcon tr={tr} />}
        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={tr.name}>
          {nameOf(tr)}
        </span>
        <TransferButtons tr={tr} />
      </div>
      {isOpen(tr) && (
        <div className="mt-1.5">
          <Bar tr={tr} />
        </div>
      )}
      <div className={cn('mt-1 truncate text-[11px] tabular-nums', tr.status === 'error' ? 'text-danger' : tr.status === 'done' ? 'text-success' : 'text-fg-3')} title={tr.message}>
        {progressText(tr, speed)}
      </div>
    </div>
  )
}

/** Card below the file browser next to a terminal: one transfer in full, several as a sum that opens into a list */
export function TransferList({ connId }: { connId: string }) {
  const items = useConnTransfers(connId)
  const [expanded, setExpanded] = useState(false)
  if (items.length === 0) return null

  const active = items.filter(isOpen)
  const counted = active.length > 0 ? items.filter((tr) => isOpen(tr) || tr.status === 'done') : []
  const total = counted.reduce((n, tr) => n + tr.total, 0)
  const bytes = counted.reduce((n, tr) => n + (tr.status === 'done' ? tr.total : tr.bytes), 0)
  const share = total > 0 ? Math.min(100, Math.round((bytes / total) * 100)) : 0
  const several = items.length > 1
  // Failed transfers need attention and are never hidden behind the sum
  const rows = !several || expanded ? items : items.filter((tr) => tr.status === 'error')
  const Arrow = expanded ? ChevronDown : ChevronUp

  return (
    <div className="mx-2 mb-2 flex max-h-[40%] shrink-0 animate-fade flex-col overflow-hidden rounded-lg bg-elevated py-1 shadow-pop" data-testid="transfer-list">
      {several && (
        <div className="shrink-0 px-3 py-1.5">
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
              data-testid="transfers-toggle"
            >
              <Arrow size={13} className="shrink-0 text-fg-3" />
              <span className="truncate">
                {active.length > 0 ? t('Transfers: {done} of {total}', { done: counted.length - active.length, total: counted.length }) : t('Transfers: {count}', { count: items.length })}
              </span>
            </button>
            {active.length > 0 && <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{share} %</span>}
            {items.length > active.length && (
              <RowButton label={t('Clear completed')} onClick={() => useTransfers.getState().clearFinished(connId)}>
                <ListX size={13} />
              </RowButton>
            )}
            {active.length > 0 && (
              // Waiting ones first, so that they do not start in the meantime
              <RowButton label={t('Cancel all')} onClick={() => [...active].reverse().forEach((tr) => api.sftp.cancelTransfer(tr.id))}>
                <X size={12} />
              </RowButton>
            )}
          </div>
          {active.length > 0 && (
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-active" role="progressbar" aria-label={t('Transfers')} aria-valuenow={share} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${share}%` }} />
            </div>
          )}
        </div>
      )}
      <div className="min-h-0 overflow-y-auto">
        {rows.slice(0, ROWS_MAX).map((tr) => (
          <TransferRow key={tr.id} tr={tr} />
        ))}
        <MoreRows count={rows.length - ROWS_MAX} />
      </div>
    </div>
  )
}

/** Wide list at the bottom of a file tab */
export function TransferQueue({ connId }: { connId: string }) {
  const items = useConnTransfers(connId)
  const speeds = useTransfers((s) => s.speeds)
  if (items.length === 0) return null
  const count = (status: TransferStatus): number => items.filter((tr) => tr.status === status).length
  const summary = [
    count('running') && t('{count} active', { count: count('running') }),
    count('waiting') && t('{count} waiting', { count: count('waiting') }),
    count('paused') && t('{count} paused', { count: count('paused') }),
    count('error') && t('{count} failed', { count: count('error') })
  ].filter(Boolean)
  const open = items.filter(isOpen)

  return (
    <div className="flex max-h-[40%] shrink-0 flex-col border-t border-line bg-window" data-testid="transfer-queue">
      <div className="flex h-9 shrink-0 items-center gap-4 px-3.5 text-xs">
        <span className="text-[13px] font-semibold">{t('Transfers')}</span>
        <span className="-ml-1.5 truncate text-fg-3">{summary.join(', ')}</span>
        <span className="flex-1" />
        {open.length > 0 && (
          <button
            type="button"
            className="shrink-0 text-accent hover:underline"
            // Waiting ones first, so that they do not start in the meantime
            onClick={() => [...open].reverse().forEach((tr) => api.sftp.cancelTransfer(tr.id))}
            data-testid="transfers-cancel-all"
          >
            {t('Cancel all')}
          </button>
        )}
        {items.length > open.length && (
          <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => useTransfers.getState().clearFinished(connId)} data-testid="transfers-clear">
            {t('Clear completed')}
          </button>
        )}
      </div>
      <div className="min-h-0 overflow-y-auto pb-1.5">
        {items.slice(0, ROWS_MAX).map((tr) => (
          <div
            key={tr.id}
            data-testid={`transfer-${tr.name}`}
            data-status={tr.status}
            className="grid h-7 grid-cols-[16px_minmax(80px,2fr)_minmax(0,2fr)_minmax(50px,1fr)_minmax(120px,2fr)_44px] items-center gap-3 px-3.5 text-[12.5px]"
          >
            {tr.status === 'done' ? <CheckCircle2 size={13} className="text-success" /> : <DirectionIcon tr={tr} />}
            <span className="truncate" title={tr.name}>
              {nameOf(tr)}
            </span>
            <span className="truncate text-fg-3" title={tr.targetDir}>
              {tr.targetDir}
            </span>
            <Bar tr={tr} />
            <span className={cn('truncate text-xs tabular-nums', tr.status === 'error' ? 'text-danger' : 'text-fg-2')} title={tr.message}>
              {progressText(tr, speedOf(speeds[tr.id] ?? []))}
            </span>
            <span className="flex justify-end">
              <TransferButtons tr={tr} />
            </span>
          </div>
        ))}
        <MoreRows count={items.length - ROWS_MAX} />
      </div>
    </div>
  )
}
