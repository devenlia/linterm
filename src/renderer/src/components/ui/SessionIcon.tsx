import { Cable, Files, Monitor, ScreenShare, SquareChevronRight, Terminal, Waypoints, type LucideIcon } from 'lucide-react'
import { colorTarget, type Protocol, type SessionConfig } from '@shared/types'
import { SESSION_COLOR_HEX } from '@/lib/util'
import { t, tk } from '@shared/i18n'
import { useColor } from '@/stores/settings'

/** Symbol of each session type; the same in the tree, the tabs and the header of a tab */
export const PROTOCOL_ICONS: Record<Protocol, LucideIcon> = {
  ssh: Terminal,
  sftp: Files,
  rdp: Monitor,
  vnc: ScreenShare,
  telnet: Waypoints,
  serial: Cable,
  command: SquareChevronRight
}

export const PROTOCOL_NAMES: Record<Protocol, string> = {
  ssh: 'SSH',
  sftp: 'SFTP',
  rdp: 'RDP',
  vnc: 'VNC',
  telnet: 'Telnet',
  serial: tk('Serial'),
  command: tk('Command')
}

/** Symbol for the type of a session, in the color of the session */
export function SessionIcon({ config, size = 15 }: { config: Pick<SessionConfig, 'protocol' | 'color'>; size?: number }) {
  const { protocol } = config
  const Icon = PROTOCOL_ICONS[protocol]
  const color = useColor(colorTarget(protocol), config.color)
  return (
    <span className="flex w-4 shrink-0 justify-center" title={t(PROTOCOL_NAMES[protocol])} data-testid={`session-type-${protocol}`}>
      <Icon size={size} strokeWidth={2.25} style={{ color: SESSION_COLOR_HEX[color] }} />
    </span>
  )
}
