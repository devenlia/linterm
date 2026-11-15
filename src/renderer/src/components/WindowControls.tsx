import { api } from '@/lib/util'

/**
 * Platzhalter für die nativen Fensterknöpfe.
 * Die Knöpfe selbst zeichnet immer das Betriebssystem:
 * - macOS: echte Ampeln oben links (hier wird nur Platz freigehalten)
 * - Windows: native Knöpfe oben rechts (siehe `WindowsControlsSpacer`)
 * - Linux: Titelleiste des Fenstermanagers
 */
export function WindowControls() {
  if (api.platform !== 'darwin') return null
  return <div className="w-[68px] shrink-0" />
}

/** Platz für die nativen Windows-Knöpfe (Minimieren/Maximieren/Schließen) rechts. */
export function WindowsControlsSpacer() {
  if (api.platform !== 'win32') return null
  return <div className="w-[138px] shrink-0" />
}
