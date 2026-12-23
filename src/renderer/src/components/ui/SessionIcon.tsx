import { Monitor, Terminal } from 'lucide-react'
import type { SessionConfig } from '@shared/types'
import { SESSION_COLOR_HEX } from '@/lib/util'

/** Symbol for the type of a session, in the color of the session; the same as in the tabs */
export function SessionIcon({ config, size = 15 }: { config: Pick<SessionConfig, 'protocol' | 'color'>; size?: number }) {
  const rdp = config.protocol === 'rdp'
  const Icon = rdp ? Monitor : Terminal
  return (
    <span className="flex w-4 shrink-0 justify-center" title={rdp ? 'RDP' : 'SSH'} data-testid={rdp ? 'session-type-rdp' : 'session-type-ssh'}>
      <Icon size={size} strokeWidth={2.25} style={{ color: SESSION_COLOR_HEX[config.color] ?? 'var(--text-2)' }} />
    </span>
  )
}
