import { DEFAULT_TERMINAL_INPUT, type TerminalInput } from './serial'
import { t } from './i18n'
import type { SessionLogMode } from './sessionLog'
import type { RdpResolution, RdpTokenMode } from './types'

/** Keepalive of new sessions in seconds */
export const DEFAULT_KEEPALIVE_SEC = 30

/** The values of the session editor that the option groups summarize */
export interface SessionOptionValues {
  startDir: string
  startCommand: string
  keepaliveSec: string
  sessionLog: SessionLogMode
  rdpResolution: RdpResolution
  rdpClipboard: boolean
  rdpToken: RdpTokenMode
  rdpTokenOwnFormat: boolean
  notes: string
}

export interface OptionGroupSummary {
  /** At least one value differs from the default or from the settings */
  customized: boolean
  /** Short text for the collapsed group */
  summary: string
}

/** Start directory, start command and keepalive of an SSH session */
export function terminalOptions(v: SessionOptionValues): OptionGroupSummary {
  const set: string[] = []
  if (v.startDir.trim()) set.push(t('Start directory'))
  if (v.startCommand.trim()) set.push(t('Start command'))
  if (v.keepaliveSec.trim() !== String(DEFAULT_KEEPALIVE_SEC)) set.push(t('Keepalive'))
  return { customized: set.length > 0, summary: set.length > 0 ? set.join(', ') : t('Default') }
}

/** Start directory and keepalive of an SFTP session */
export function filesOptions(v: SessionOptionValues): OptionGroupSummary {
  return terminalOptions({ ...v, startCommand: '' })
}

/** What the keys of a serial or Telnet connection send */
export function inputOptions(v: TerminalInput): OptionGroupSummary {
  const set: string[] = []
  if (v.newline !== DEFAULT_TERMINAL_INPUT.newline) set.push(t('Enter key'))
  if (v.backspace !== DEFAULT_TERMINAL_INPUT.backspace) set.push(t('Backspace key'))
  if (v.lineDelayMs !== DEFAULT_TERMINAL_INPUT.lineDelayMs) set.push(t('Pause when pasting'))
  if (v.localEcho !== DEFAULT_TERMINAL_INPUT.localEcho) set.push(t('Local echo'))
  return { customized: set.length > 0, summary: set.length > 0 ? set.join(', ') : t('Default') }
}

/** Display of a VNC session */
export function vncOptions(v: { viewOnly: boolean; clipboard: boolean }): OptionGroupSummary {
  const parts = [...(v.viewOnly ? [t('View only')] : []), v.clipboard ? t('Clipboard shared') : t('Clipboard not shared')]
  return { customized: v.viewOnly || !v.clipboard, summary: parts.join(' · ') }
}

/** Session log of an SSH session; `globalLog` is the setting that "default" follows */
export function sessionLogOptions(v: SessionOptionValues, globalLog: boolean): OptionGroupSummary {
  if (v.sessionLog === 'default') return { customized: false, summary: globalLog ? t('As in the settings: log') : t('As in the settings: do not log') }
  return { customized: true, summary: v.sessionLog === 'on' ? t('Log') : t('Do not log') }
}

/** Resolution and clipboard of an RDP session */
export function displayOptions(v: SessionOptionValues): OptionGroupSummary {
  const resolution = v.rdpResolution === 'dynamic' || v.rdpResolution === 'fullscreen' ? t('Fit to tab') : v.rdpResolution.replace('x', ' × ')
  const clipboard = v.rdpClipboard ? t('Clipboard shared') : t('Clipboard not shared')
  return { customized: !(v.rdpResolution === 'dynamic' || v.rdpResolution === 'fullscreen') || !v.rdpClipboard, summary: `${resolution} · ${clipboard}` }
}

/** Two-factor token of an RDP session; `globalToken` is the setting that "default" follows */
export function tokenOptions(v: SessionOptionValues, globalToken: boolean): OptionGroupSummary {
  const customized = v.rdpToken !== 'default' || v.rdpTokenOwnFormat
  const mode =
    v.rdpToken === 'default'
      ? globalToken
        ? t('As in the settings: ask for a token')
        : t('As in the settings: do not ask')
      : v.rdpToken === 'on'
        ? t('Ask for a token')
        : t('Do not ask')
  const on = v.rdpToken === 'on' || (v.rdpToken === 'default' && globalToken)
  return { customized, summary: on && v.rdpTokenOwnFormat ? `${mode} · ${t('Own format')}` : mode }
}

/** Notes: the first line, shortened */
export function notesOptions(v: SessionOptionValues): OptionGroupSummary {
  const first = v.notes.trim().split(/\r?\n/)[0] ?? ''
  if (!first) return { customized: false, summary: t('None') }
  return { customized: true, summary: first.length > 60 ? `${first.slice(0, 59)}…` : first }
}
