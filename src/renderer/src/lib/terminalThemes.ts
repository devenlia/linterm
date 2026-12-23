import type { ITheme } from '@xterm/xterm'
import type { TerminalThemeName } from '@shared/types'
import { tk } from '@shared/i18n'

/** All themes define their background as #rrggbb */
export type TerminalTheme = ITheme & { background: string }

const graphite: TerminalTheme = {
  background: '#0e1216',
  foreground: '#e6ebf0',
  cursor: '#2dd4bf',
  cursorAccent: '#0e1216',
  selectionBackground: 'rgba(45, 212, 191, 0.3)',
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

const paper: TerminalTheme = {
  background: '#fbfcfd',
  foreground: '#14191f',
  cursor: '#0f766e',
  cursorAccent: '#fbfcfd',
  selectionBackground: 'rgba(13, 148, 136, 0.22)',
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

const midnight: TerminalTheme = {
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

const solarizedDark: TerminalTheme = {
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

const solarizedLight: TerminalTheme = {
  background: '#fdf6e3',
  foreground: '#586e75',
  cursor: '#268bd2',
  cursorAccent: '#fdf6e3',
  selectionBackground: 'rgba(38, 139, 210, 0.25)',
  black: '#073642',
  red: '#dc322f',
  green: '#859900',
  yellow: '#b58900',
  blue: '#268bd2',
  magenta: '#d33682',
  cyan: '#2aa198',
  white: '#eee8d5',
  brightBlack: '#002b36',
  brightRed: '#cb4b16',
  brightGreen: '#586e75',
  brightYellow: '#657b83',
  brightBlue: '#839496',
  brightMagenta: '#6c71c4',
  brightCyan: '#93a1a1',
  brightWhite: '#fdf6e3'
}

/** Pure black background, saturated colors that all reach at least 7:1 against it */
const contrastDark: TerminalTheme = {
  background: '#000000',
  foreground: '#ffffff',
  cursor: '#ffff00',
  cursorAccent: '#000000',
  selectionBackground: 'rgba(255, 255, 255, 0.35)',
  black: '#000000',
  red: '#ff6e6e',
  green: '#4dff4d',
  yellow: '#ffff4d',
  blue: '#8cb4ff',
  magenta: '#ff8cff',
  cyan: '#4dffff',
  white: '#e6e6e6',
  brightBlack: '#b3b3b3',
  brightRed: '#ffa3a3',
  brightGreen: '#a3ffa3',
  brightYellow: '#ffffa3',
  brightBlue: '#bdd4ff',
  brightMagenta: '#ffbdff',
  brightCyan: '#a3ffff',
  brightWhite: '#ffffff'
}

/** Pure white background, dark colors that all reach at least 7:1 against it */
const contrastLight: TerminalTheme = {
  background: '#ffffff',
  foreground: '#000000',
  cursor: '#0000c0',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(0, 0, 192, 0.25)',
  black: '#000000',
  red: '#a00000',
  green: '#005f00',
  yellow: '#5c4a00',
  blue: '#0000c0',
  magenta: '#8a008a',
  cyan: '#005a66',
  white: '#4d4d4d',
  brightBlack: '#333333',
  brightRed: '#8a0000',
  brightGreen: '#004d00',
  brightYellow: '#4a3b00',
  brightBlue: '#00008a',
  brightMagenta: '#700070',
  brightCyan: '#00474f',
  brightWhite: '#000000'
}

export const TERMINAL_THEME_LABEL: Record<TerminalThemeName, string> = {
  auto: tk('Automatic (follows the theme)'),
  graphite: tk('Graphite (dark)'),
  paper: tk('Paper (light)'),
  midnight: tk('Midnight (dark)'),
  'solarized-dark': tk('Solarized (dark)'),
  'solarized-light': tk('Solarized (light)'),
  'contrast-dark': tk('High contrast (dark)'),
  'contrast-light': tk('High contrast (light)')
}

/** Dark background (by the brightness of its green part, which counts most) */
export const isDarkTheme = (theme: TerminalTheme): boolean => parseInt(theme.background.slice(3, 5), 16) < 0x80

export function resolveTerminalTheme(name: TerminalThemeName, appDark: boolean): TerminalTheme {
  switch (name) {
    case 'graphite':
      return graphite
    case 'paper':
      return paper
    case 'midnight':
      return midnight
    case 'solarized-dark':
      return solarizedDark
    case 'solarized-light':
      return solarizedLight
    case 'contrast-dark':
      return contrastDark
    case 'contrast-light':
      return contrastLight
    default:
      return appDark ? graphite : paper
  }
}
