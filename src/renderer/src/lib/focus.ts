/** Nach dem Schließen eines Dialogs den Fokus zurück ins aktive Terminal geben. */
let restore: () => boolean = () => false

export function setFocusRestorer(fn: () => boolean): void {
  restore = fn
}

/** Für Radix `onCloseAutoFocus`: verhindert den Standard nur, wenn ein Terminal den Fokus bekommt. */
export function restoreFocusAfterDialog(e: Event): void {
  if (restore()) e.preventDefault()
}

/**
 * Gives the focus to the login form in a tab. Returns false when the tab has none.
 * A field of the form that already has the focus keeps it.
 */
export function focusLoginForm(termId: string): boolean {
  const form = document.querySelector<HTMLElement>(`[data-login-form="${CSS.escape(termId)}"]`)
  if (!form) return false
  if (!form.contains(document.activeElement)) form.querySelector('input')?.focus()
  return true
}

/** Gives the focus to the file list of a file tab. Returns false when the tab shows no files. */
export function focusFileList(termId: string): boolean {
  const view = document.querySelector<HTMLElement>(`[data-files-view="${CSS.escape(termId)}"]`)
  if (!view) return false
  if (!view.contains(document.activeElement)) view.querySelector<HTMLElement>('[data-pane-current="true"] [role="listbox"]')?.focus()
  return true
}

/** Gives the focus to the active terminal or remote desktop, e.g. after the button that had it was hidden */
export function focusActiveTerminal(): void {
  restore()
}
