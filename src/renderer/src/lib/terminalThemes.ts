import type { ITheme } from '@xterm/xterm'
import type { TerminalThemeName } from '@shared/types'
import { tk } from '@shared/i18n'

const graphite: ITheme = {
  background: '#1a1a1c',
  foreground: '#e5e5ea',
  cursor: '#0a84ff',
  cursorAccent: '#1a1a1c',
  selectionBackground: 'rgba(10, 132, 255, 0.35)',
  black: '#2c2c2e',
  red: '#ff6961',
  green: '#5fd068',
  yellow: '#ffd60a',
  blue: '#5aa9ff',
  magenta: '#d68cff',
  cyan: '#64d2ff',
  white: '#d1d1d6',
  brightBlack: '#636366',
  brightRed: '#ff8a80',
  brightGreen: '#7ee787',
  brightYellow: '#ffe066',
  brightBlue: '#82c0ff',
  brightMagenta: '#e5b3ff',
  brightCyan: '#99e3ff',
  brightWhite: '#ffffff'
}

const paper: ITheme = {
  background: '#ffffff',
  foreground: '#1d1d1f',
  cursor: '#007aff',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(0, 122, 255, 0.22)',
  black: '#1d1d1f',
  red: '#d70015',
  green: '#248a3d',
  yellow: '#a05a00',
  blue: '#0040dd',
  magenta: '#8944ab',
  cyan: '#0071a4',
  white: '#8e8e93',
  brightBlack: '#6e6e73',
  brightRed: '#ff3b30',
  brightGreen: '#28a745',
  brightYellow: '#c27c00',
  brightBlue: '#007aff',
  brightMagenta: '#af52de',
  brightCyan: '#0a9fd6',
  brightWhite: '#3a3a3c'
}

const midnight: ITheme = {
  background: '#0f1117',
  foreground: '#c9d1d9',
  cursor: '#58a6ff',
  cursorAccent: '#0f1117',
  selectionBackground: 'rgba(88, 166, 255, 0.3)',
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#6e7681',
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc'
}

const solarizedDark: ITheme = {
  background: '#002b36',
  foreground: '#93a1a1',
  cursor: '#268bd2',
  cursorAccent: '#002b36',
  selectionBackground: 'rgba(38, 139, 210, 0.35)',
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#586e75',
  brightRed: '#cb4b16',
  brightGreen: '#93a1a1',
  brightYellow: '#839496',
  brightBlue: '#839496',
  brightMagenta: '#6c71c4',
  brightCyan: '#93a1a1',
  brightWhite: '#fdf6e3'
}

export const TERMINAL_THEME_LABEL: Record<TerminalThemeName, string> = {
  auto: tk('Automatic (matches the appearance)'),
  graphite: tk('Graphite (dark)'),
  paper: tk('Paper (light)'),
  midnight: tk('Midnight (dark)'),
  'solarized-dark': tk('Solarized (dark)')
}

export function resolveTerminalTheme(name: TerminalThemeName, appDark: boolean): ITheme {
  switch (name) {
    case 'graphite':
      return graphite
    case 'paper':
      return paper
    case 'midnight':
      return midnight
    case 'solarized-dark':
      return solarizedDark
    default:
      return appDark ? graphite : paper
  }
}
