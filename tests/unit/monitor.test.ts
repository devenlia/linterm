import { describe, expect, it } from 'vitest'
import { formatRate, formatUptime, parseStats } from '@shared/monitor'

const sample = (cpuUser: number, cpuIdle: number, rx: number, tx: number): string =>
  [
    `cpu  ${cpuUser} 0 100 ${cpuIdle} 50 0 0 0 0 0`,
    '@@',
    'MemTotal:        4000000 kB\nMemAvailable:    1000000 kB\nSwapTotal:       2000000 kB\nSwapFree:        1500000 kB',
    '@@',
    '/dev/sda1        100000000 40000000 60000000      40% /',
    '@@',
    '0.52 0.40 0.31 1/234 5678',
    '@@',
    '93784.12 180000.00',
    '@@',
    `    lo: 999999 1 0 0 0 0 0 0 999999 1 0 0 0 0 0 0\n  eth0: ${rx} 10 0 0 0 0 0 0 ${tx} 10 0 0 0 0 0 0`,
    '@@',
    '4'
  ].join('\n')

describe('Server-Auslastung', () => {
  it('liest Speicher, Festplatte, Last und Laufzeit', () => {
    const { stats } = parseStats(sample(1000, 8000, 5000, 2000), null, 1000)
    expect(stats.cpu).toBeNull() // erst ab der zweiten Abfrage
    expect(stats.cores).toBe(4)
    expect(stats.memTotal).toBe(4000000 * 1024)
    expect(stats.memUsed).toBe(3000000 * 1024)
    expect(stats.swapUsed).toBe(500000 * 1024)
    expect(stats.diskUsed).toBe(40000000 * 1024)
    expect(stats.diskTotal).toBe(100000000 * 1024)
    expect(stats.load).toEqual([0.52, 0.4, 0.31])
    expect(Math.round(stats.uptimeSec)).toBe(93784)
    expect(stats.rxRate).toBeNull()
  })

  it('berechnet CPU-Auslastung und Netzwerk-Raten aus der Differenz (ohne lo)', () => {
    const first = parseStats(sample(1000, 8000, 5000, 2000), null, 1000)
    // +300 Arbeit, +700 Leerlauf → 30 %; +3000 B rx in 3 s → 1000 B/s
    const { stats } = parseStats(sample(1300, 8700, 8000, 2600), first.counters, 4000)
    expect(stats.cpu).toBeCloseTo(30, 5)
    expect(stats.rxRate).toBe(1000)
    expect(stats.txRate).toBe(200)
  })

  it('erkennt Nicht-Linux-Systeme', () => {
    expect(() => parseStats('sh: /proc/stat: No such file', null, 0)).toThrow(/Linux/)
  })

  it('formatiert die Laufzeit', () => {
    expect(formatUptime(93784)).toBe('1 d 2 h')
    expect(formatUptime(3700)).toBe('1 h 1 min')
    expect(formatUptime(120)).toBe('2 min')
  })

  it('rundet den Netzwerk-Durchsatz', () => {
    expect(formatRate(0)).toBe('0 KB/s')
    expect(formatRate(300)).toBe('0 KB/s')
    expect(formatRate(236606)).toBe('231 KB/s')
    expect(formatRate(999 * 1024)).toBe('999 KB/s')
    expect(formatRate(1.234 * 1024 * 1024)).toBe('1.2 MB/s')
    expect(formatRate(56.7 * 1024 * 1024)).toBe('57 MB/s')
    expect(formatRate(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GB/s')
    expect(formatRate(999.7 * 1024)).toBe('1.0 MB/s')
    expect(formatRate(9.97 * 1024 * 1024)).toBe('10 MB/s')
  })
})

describe('Server load in German', () => {
  it('formats uptime and rates with the German locale', async () => {
    const { setLocale } = await import('@shared/i18n')
    setLocale('de')
    try {
      expect(formatUptime(93784)).toBe('1 T 2 Std')
      expect(formatRate(1.234 * 1024 * 1024)).toBe('1,2 MB/s')
    } finally {
      setLocale('en')
    }
  })
})
