import { useLayoutEffect, type CSSProperties } from 'react'
import { Loader2, Monitor, Terminal } from 'lucide-react'
import { t } from '@shared/i18n'
import { framing, portLabel } from '@shared/serial'
import { HEADER_HEIGHT } from '@shared/tabHeader'
import { folderPath } from '@shared/tree'
import { getEntry } from '@/lib/terminals'
import { isDarkTheme, resolveTerminalTheme } from '@/lib/terminalThemes'
import { cn, isMac, rdpTabColor, SESSION_COLOR_HEX, shortcutLabel, tabColor } from '@/lib/util'
import { useLoginPrompt } from '@/stores/loginPrompts'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { useCombinedTree } from '@/stores/shared'
import { setTabFlow, useTabHeaders } from '@/stores/tabHeaders'
import { useTabNotices } from '@/stores/tabNotices'
import { connOfTerm, connTarget, isDesktop, isShell, isStream, useConnColor, useTabs, type Conn } from '@/stores/tabs'
import { PROTOCOL_ICONS } from '../ui/SessionIcon'
import { LoginPrompt } from './LoginPrompt'
import { NoticeDetails } from './TabNotice'

/**
 * Header of a tab: symbol, name and address of the session, in the color that comes from the tab above. It covers the
 * tab while the connection is established and the user logs in, and when the connection fails. After that it stays above the output of the terminal and
 * scrolls away with it (see `showHeader` in lib/terminals.ts).
 */
export function TabHeader({ termId }: { termId: string }) {
  const conn = useTabs((s) => connOfTerm(termId, s))
  const prompt = useLoginPrompt(termId)
  const notice = useTabNotices((s) => (s[termId]?.place === 'header' ? s[termId] : undefined))
  const height = useTabHeaders((s) => s.heights[termId])
  const enabled = useSettings((s) => s.settings.showTabHeader)
  const terminalTheme = useSettings((s) => s.settings.terminalTheme)
  const appDark = useSettings((s) => s.dark)
  const sessionColor = useConnColor(conn)
  const tree = useCombinedTree(useSessions((s) => s.tree))

  // The first connection of a terminal; later its output stays visible
  const stream = !!conn && isStream(conn)
  const connecting = enabled && (conn?.kind === 'ssh' || stream) && conn?.status === 'connecting' && isShell(termId) && !getEntry(termId)?.used
  // Streams make room for the header before they connect, because their output can start at once
  const full = !!prompt || !!notice || (connecting && (stream ? !!height : !height))
  const theme = conn && isDesktop(conn) ? null : resolveTerminalTheme(terminalTheme, appDark)
  const dark = theme ? isDarkTheme(theme) : appDark
  const flow = full ? 1 : height ? height.visible / height.total : 0

  useLayoutEffect(() => setTabFlow(termId, flow), [termId, flow])
  useLayoutEffect(() => () => setTabFlow(termId, 0), [termId])

  if (!conn || flow === 0) return null

  const background = theme?.background ?? 'var(--bg-content)'
  const color = theme ? tabColor(sessionColor, 'active', background, dark) : rdpTabColor(sessionColor, dark)
  const symbolColor = SESSION_COLOR_HEX[sessionColor]
  const Symbol = conn.kind === 'remoting' ? Monitor : conn.kind === 'local' ? Terminal : PROTOCOL_ICONS[conn.kind]
  const folder = folderPath(tree, conn.sessionId).join(' / ')
  const style = {
    ...(theme ? { '--bg-content': background } : {}),
    ...(full ? { background } : { height: height?.visible })
  } as CSSProperties
  const glow = {
    height: full ? HEADER_HEIGHT : height?.visible,
    '--flow': `color-mix(in srgb, ${color} ${Math.round(flow * 100)}%, ${background})`
  } as CSSProperties

  return (
    <div
      data-theme={dark ? 'dark' : 'light'}
      data-testid="tab-header"
      data-state={prompt ? 'login' : notice && !notice.retrying ? 'failed' : full ? 'connecting' : 'ready'}
      className={cn('absolute inset-x-0 top-0 text-fg', full ? 'bottom-0 z-20 overflow-auto' : 'pointer-events-none z-[4] overflow-hidden')}
      style={style}
      // The menu of the terminal does not apply to the login
      onContextMenu={full ? (e) => e.stopPropagation() : undefined}
    >
      <div className="tab-flow" style={glow} />
      <div className="relative px-7 pt-6" style={full || !height ? undefined : { transform: `translateY(${height.visible - height.total}px)` }}>
        <div className="flex items-center gap-4">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[13px] border"
            style={{
              color: symbolColor,
              borderColor: `color-mix(in srgb, ${symbolColor} 38%, transparent)`,
              background: `linear-gradient(145deg, color-mix(in srgb, ${symbolColor} 32%, ${background}), color-mix(in srgb, ${symbolColor} 13%, ${background}))`
            }}
          >
            <Symbol size={24} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xl leading-6 font-semibold tracking-tight">{conn.label}</div>
            <div className="mt-0.5 truncate text-[13px] text-fg-2">
              {conn.serial ? serialTarget(conn.label, conn.serial) : connTarget(conn)}
              {folder && <span className="text-fg-3"> · {folder}</span>}
            </div>
          </div>
        </div>
        {!full && <Shortcuts files={conn.kind === 'ssh'} />}
        {full && (
          <div className="max-w-[484px] pt-6 pb-6 sm:pl-16">
            {prompt ? (
              <LoginPrompt key={prompt.requestId} prompt={prompt} termId={termId} />
            ) : notice ? (
              <NoticeDetails termId={termId} notice={notice} />
            ) : (
              // Fast connections are ready before this appears
              <div className="animate-fade flex items-center gap-2.5 text-[13px] text-fg-2 [animation-delay:400ms] [animation-fill-mode:backwards]">
                <Loader2 size={15} className="animate-spin" /> {conn.kind === 'command' ? t('Starting …') : t('Connecting …')}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Port and settings; the port is left out when it is already the name of the tab */
function serialTarget(label: string, { path, options }: NonNullable<Conn['serial']>): string {
  const port = portLabel(path)
  return [...(port === label ? [] : [port]), t('{rate} baud', { rate: options.baudRate }), framing(options)].join(' · ')
}

/** One line; shortcuts that do not fit next to the others are left out */
function Shortcuts({ files }: { files: boolean }) {
  const shortcuts = [
    { keys: shortcutLabel('D'), label: t('Split right') },
    ...(files ? [{ keys: shortcutLabel('O'), label: t('Files') }] : []),
    { keys: shortcutLabel('P'), label: t('Search') }
  ]
  return (
    <div className="animate-fade mt-4 flex h-6 flex-wrap gap-x-6 gap-y-4 overflow-hidden pl-16 text-xs text-fg-3" data-testid="tab-header-shortcuts">
      {shortcuts.map(({ keys, label }) => (
        <span key={keys} className="flex h-6 items-center gap-1.5 whitespace-nowrap">
          {(isMac ? [...keys] : keys.split('+')).map((key) => (
            <kbd key={key} className="min-w-5 rounded border border-b-2 border-line-strong px-1 py-px text-center font-sans text-[11px] text-fg-2">
              {key}
            </kbd>
          ))}
          <span className="ml-0.5">{label}</span>
        </span>
      ))}
    </div>
  )
}
