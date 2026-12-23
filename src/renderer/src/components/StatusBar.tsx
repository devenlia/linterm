import { ArrowDown, ArrowUp, Clock, Cpu, Gauge, HardDrive, LockOpen, MemoryStick } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { MonitorEvent } from '@shared/api'
import { formatRate, formatUptime } from '@shared/monitor'
import { api, cn, formatBytes } from '@/lib/util'
import { getSession } from '@/stores/sessions'
import { sessionTarget, userAtHost, useSettings } from '@/stores/settings'
import { activeConn, useTabs } from '@/stores/tabs'
import { SerialControls } from './SerialControls'
import { StatusDot, Tip } from './ui'
import { portLabel } from '@shared/serial'
import { localeTag, t } from '@shared/i18n'

/** Status bar with the server load of the active tab. */
export function StatusBar() {
  const enabled = useSettings((s) => s.settings.showHostStats)
  // Die Leiste zeigt die Verbindung des aktiven Bereichs (bei geteilter Ansicht wechselt sie mit)
  const conn = useTabs((s) => activeConn(s))
  const connId = conn?.id
  const status = conn?.status
  const [data, setData] = useState<MonitorEvent | null>(null)

  const ready = status === 'ready'
  const isLocal = conn?.kind === 'local'
  /** Load of the server is only available for SSH and this computer */
  const metrics = conn?.kind === 'local' || (conn?.kind === 'ssh' && !conn.filesOnly)
  const filesOnly = !!conn?.filesOnly
  useEffect(() => {
    setData(null)
    // The accounts of SFTP sessions often cannot run commands
    if (!enabled || !ready || !connId || !metrics) return
    const id = connId
    const off = api.monitor.onStats((e) => {
      if (e.connId === id) setData(e)
    })
    api.monitor.start(id, isLocal)
    return () => {
      off()
      api.monitor.stop(id)
    }
  }, [enabled, ready, connId, isLocal, metrics])

  // Always there for connections that are controlled here or that are not encrypted
  const unencrypted = conn?.kind === 'telnet' || conn?.kind === 'vnc'
  if (!conn || (!enabled && conn.kind !== 'serial' && !unencrypted)) return null
  const session = isLocal ? undefined : getSession(conn.sessionId)
  const target = isLocal ? t('This computer') : conn.serial ? portLabel(conn.serial.path) : session ? conn.override?.username !== undefined
        ? userAtHost(conn.override.username, session.config.host, session.config.protocol)
        : sessionTarget(session.config) : conn.label
  const s = data?.stats

  return (
    <div
      className="flex h-7 shrink-0 items-center gap-4 overflow-hidden border-t border-line bg-window px-3 text-[11.5px] whitespace-nowrap text-fg-2"
      data-testid="status-bar"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <StatusDot status={status} />
        <span className="truncate font-medium text-fg">{target}</span>
      </span>
      {unencrypted && (
        <span className="flex shrink-0 items-center gap-1.5 text-warning" data-testid="unencrypted">
          <LockOpen size={12} /> {t('Unencrypted')}
        </span>
      )}
      {conn.kind === 'remoting' ? (
        <span className="text-fg-3">{t('PowerShell Remoting')}</span>
      ) : conn.kind === 'serial' && ready ? (
        <SerialControls key={conn.id} conn={conn} />
      ) : conn.kind === 'rdp' ? (
        <span className="text-fg-3">{ready ? t('Remote desktop connected') : status === 'connecting' ? t('Connecting …') : t('Not connected')}</span>
      ) : ready && filesOnly ? (
        <span className="text-fg-3">{t('SFTP connected')}</span>
      ) : !ready ? (
        <span className="text-fg-3">{status === 'connecting' ? t('Connecting …') : t('Not connected')}</span>
      ) : !metrics ? (
        <span className="text-fg-3">{conn.kind === 'command' ? t('Running') : t('Connected')}</span>
      ) : data?.error && !s ? (
        <span className="text-fg-3" title={data.error}>
          {t('System metrics not available')}
        </span>
      ) : !s ? (
        <span className="text-fg-3">{t('Loading system metrics …')}</span>
      ) : (
        <>
          <Item icon={<Cpu size={12} />} label="CPU" tip={t('{count} cores', { count: s.cores })}>
            {s.cpu === null ? '…' : `${Math.round(s.cpu)} %`}
            <Meter value={s.cpu ?? 0} />
          </Item>
          <Item icon={<MemoryStick size={12} />} label="RAM" tip={s.swapTotal ? `Swap: ${formatBytes(s.swapUsed)} / ${formatBytes(s.swapTotal)}` : undefined}>
            {formatBytes(s.memUsed)} / {formatBytes(s.memTotal)}
            <Meter value={s.memTotal ? (s.memUsed / s.memTotal) * 100 : 0} />
          </Item>
          <Item icon={<HardDrive size={12} />} label={t('Disk /')} tip={t('Usage of the root partition')}>
            {formatBytes(s.diskUsed)} / {formatBytes(s.diskTotal)}
            <Meter value={s.diskTotal ? (s.diskUsed / s.diskTotal) * 100 : 0} />
          </Item>
          <Item icon={<Gauge size={12} />} label={t('Load')} tip={t('Load average (1 / 5 / 15 min): {values}', { values: s.load.map((l) => l.toFixed(2)).join(' / ') })}>
            <span className={cn(s.load[0] > s.cores ? 'text-danger' : s.load[0] > s.cores * 0.7 ? 'text-warning' : '')}>
              {s.load[0].toLocaleString(localeTag(), { maximumFractionDigits: 2 })}
            </span>
          </Item>
          <Item icon={<Clock size={12} />} label={t('Uptime')}>
            {formatUptime(s.uptimeSec)}
          </Item>
          <Item icon={<ArrowDown size={12} />} label={t('Network')} tip={t('Received / sent (all interfaces)')}>
            <span className="inline-block min-w-[58px]">{s.rxRate === null ? '…' : formatRate(s.rxRate)}</span>
            <ArrowUp size={12} className="ml-1 text-fg-3" />
            <span className="inline-block min-w-[58px]">{s.txRate === null ? '…' : formatRate(s.txRate)}</span>
          </Item>
        </>
      )}
    </div>
  )
}

function Item({ icon, label, tip, children }: { icon: ReactNode; label: string; tip?: string; children: ReactNode }) {
  const content = (
    <span className="flex shrink-0 items-center gap-1.5 tabular-nums" aria-label={label}>
      <span className="text-fg-3">{icon}</span>
      {children}
    </span>
  )
  return tip ? (
    <Tip label={`${label} · ${tip}`} side="top">
      {content}
    </Tip>
  ) : (
    <Tip label={label} side="top">
      {content}
    </Tip>
  )
}

function Meter({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value))
  return (
    <span className="relative ml-0.5 inline-block h-[5px] w-10 overflow-hidden rounded-full bg-active">
      <span
        className={cn('absolute inset-y-0 left-0 rounded-full transition-[width] duration-500', v > 90 ? 'bg-danger' : v > 70 ? 'bg-warning' : 'bg-success')}
        style={{ width: `${v}%` }}
      />
    </span>
  )
}
