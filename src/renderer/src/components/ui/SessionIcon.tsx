import { Files, Monitor, Terminal } from 'lucide-react'
import type { SessionConfig } from '@shared/types'
import { SESSION_COLOR_HEX } from '@/lib/util'
import { useColor } from '@/stores/settings'

/** Symbol for the type of a session, in the color of the session; the same as in the tabs */
export function SessionIcon({ config, size = 15 }: { config: Pick<SessionConfig, 'protocol' | 'color'>; size?: number }) {
  const { protocol } = config
  const Icon = protocol === 'rdp' ? Monitor : protocol === 'sftp' ? Files : Terminal
  const color = useColor(protocol, config.color)
  return (
    <span className="flex w-4 shrink-0 justify-center" title={protocol.toUpperCase()} data-testid={`session-type-${protocol}`}>
      <Icon size={size} strokeWidth={2.25} style={{ color: SESSION_COLOR_HEX[color] }} />
    </span>
  )
}
