/** Farben der nativen Windows-Fensterknöpfe (passend zur Toolbar). */
export function titleBarOverlay(dark: boolean): Electron.TitleBarOverlayOptions {
  return { color: dark ? '#12161b' : '#eef1f4', symbolColor: dark ? '#e6ebf0' : '#14191f', height: 43 }
}
