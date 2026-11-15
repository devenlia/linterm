/** Farben der nativen Windows-Fensterknöpfe (passend zur Toolbar). */
export function titleBarOverlay(dark: boolean): Electron.TitleBarOverlayOptions {
  return { color: dark ? '#1c1c1e' : '#f5f5f7', symbolColor: dark ? '#f5f5f7' : '#1d1d1f', height: 43 }
}
