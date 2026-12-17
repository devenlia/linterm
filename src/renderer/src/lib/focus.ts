/** Nach dem Schließen eines Dialogs den Fokus zurück ins aktive Terminal geben. */
let restore: () => boolean = () => false

export function setFocusRestorer(fn: () => boolean): void {
  restore = fn
}

/** Für Radix `onCloseAutoFocus`: verhindert den Standard nur, wenn ein Terminal den Fokus bekommt. */
export function restoreFocusAfterDialog(e: Event): void {
  if (restore()) e.preventDefault()
}

/** Gives the focus to the active terminal or remote desktop, e.g. after the button that had it was hidden */
export function focusActiveTerminal(): void {
  restore()
}
