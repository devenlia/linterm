import { localeTag, t } from './i18n'
/**
 * Server-Auslastung aus /proc lesen (Linux).
 * Ein einziger Befehl pro Abfrage; die Ausgabe wird hier ausgewertet.
 */

export const MONITOR_COMMAND = [
  'LC_ALL=C',
  "sh -c '",
  'head -n1 /proc/stat; echo @@;',
  "grep -E \"^(MemTotal|MemAvailable|SwapTotal|SwapFree):\" /proc/meminfo; echo @@;",
  'df -Pk / | tail -n1; echo @@;',
  'cat /proc/loadavg; echo @@;',
  'cat /proc/uptime; echo @@;',
  'tail -n +3 /proc/net/dev; echo @@;',
  '(nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo)',
  "'"
].join(' ')

/** Zähler aus der vorigen Abfrage (für Raten wie CPU-% und Netzwerk/s). */
export interface MonitorCounters {
  at: number
  cpuTotal: number
  cpuIdle: number
  rx: number
  tx: number
}

export interface HostStats {
  /** CPU-Auslastung 0–100 (null bei der ersten Abfrage) */
  cpu: number | null
  cores: number
  memUsed: number
  memTotal: number
  swapUsed: number
  swapTotal: number
  diskUsed: number
  diskTotal: number
  load: [number, number, number]
  uptimeSec: number
  /** Bytes pro Sekunde (null bei der ersten Abfrage) */
  rxRate: number | null
  txRate: number | null
}

function num(v: string | undefined): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function parseStats(
  output: string,
  prev: MonitorCounters | null,
  now: number
): { stats: HostStats; counters: MonitorCounters } {
  const parts = output.split('@@').map((p) => p.trim())
  if (parts.length < 7 || !parts[0]!.startsWith('cpu')) throw new Error(t('Linux system data (/proc) is not available'))
  const [statLine, meminfo, dfLine, loadavg, uptime, netdev, nproc] = parts as [string, string, string, string, string, string, string]

  // CPU: user nice system idle iowait irq softirq steal …
  const cpuFields = statLine.split(/\s+/).slice(1).map(num)
  const idle = (cpuFields[3] ?? 0) + (cpuFields[4] ?? 0)
  const total = cpuFields.slice(0, 8).reduce((a, b) => a + b, 0)
  let cpu: number | null = null
  if (prev && total > prev.cpuTotal) {
    const dt = total - prev.cpuTotal
    const di = idle - prev.cpuIdle
    cpu = Math.max(0, Math.min(100, ((dt - di) / dt) * 100))
  }

  // Speicher (kB)
  const mem: Record<string, number> = {}
  for (const line of meminfo.split('\n')) {
    const m = /^(\w+):\s+(\d+)/.exec(line.trim())
    if (m) mem[m[1]!] = num(m[2]) * 1024
  }
  const memTotal = mem.MemTotal ?? 0
  const memUsed = Math.max(0, memTotal - (mem.MemAvailable ?? 0))
  const swapTotal = mem.SwapTotal ?? 0
  const swapUsed = Math.max(0, swapTotal - (mem.SwapFree ?? 0))

  // Festplatte /: Filesystem 1024-blocks Used Available Capacity Mounted
  const df = dfLine.split(/\s+/)
  const diskUsed = num(df[2]) * 1024
  const diskTotal = (num(df[2]) + num(df[3])) * 1024

  const la = loadavg.split(/\s+/)
  const load: [number, number, number] = [num(la[0]), num(la[1]), num(la[2])]
  const uptimeSec = num(uptime.split(/\s+/)[0])

  // Netzwerk: Summe aller Schnittstellen außer lo
  let rx = 0
  let tx = 0
  for (const line of netdev.split('\n')) {
    const m = /^\s*([^:]+):\s*(.*)$/.exec(line)
    if (!m || m[1]!.trim() === 'lo') continue
    const f = m[2]!.trim().split(/\s+/).map(num)
    rx += f[0] ?? 0
    tx += f[8] ?? 0
  }
  let rxRate: number | null = null
  let txRate: number | null = null
  if (prev && now > prev.at && rx >= prev.rx && tx >= prev.tx) {
    const sec = (now - prev.at) / 1000
    rxRate = (rx - prev.rx) / sec
    txRate = (tx - prev.tx) / sec
  }

  return {
    stats: {
      cpu,
      cores: Math.max(1, num(nproc.split('\n')[0])),
      memUsed,
      memTotal,
      swapUsed,
      swapTotal,
      diskUsed,
      diskTotal,
      load,
      uptimeSec,
      rxRate,
      txRate
    },
    counters: { at: now, cpuTotal: total, cpuIdle: idle, rx, tx }
  }
}

export function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return t('{d} d {h} h', { d, h })
  if (h > 0) return t('{h} h {m} min', { h, m })
  return t('{m} min', { m })
}

/** Netzwerk-Durchsatz grob gerundet, damit die Anzeige ruhig bleibt. */
export function formatRate(bytesPerSec: number): string {
  const kb = bytesPerSec / 1024
  if (kb < 999.5) return `${Math.round(kb)} KB/s`
  const mb = kb / 1024
  if (mb < 9.95) return `${mb.toLocaleString(localeTag(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB/s`
  if (mb < 999.5) return `${Math.round(mb)} MB/s`
  return `${(mb / 1024).toLocaleString(localeTag(), { maximumFractionDigits: 1 })} GB/s`
}
