import { activeConn, activeIsFiles, activeTermId } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { t } from '@shared/i18n'
import { vncCtrlAltDel, vncFocus } from './vnc'
import { rdpCtrlAltDel, rdpFocus } from './rdp'
import { focusPane } from './terminals'
import { api } from './util'

/**
 * Session actions in the top bar, the command palette and keyboard shortcuts.
 * They always act on the active tab.
 */

/** Answers the password prompt of the active SSH terminal with the saved password (sent by the main process). */
export async function sendSavedPassword(): Promise<void> {
  const termId = activeTermId()
  const conn = activeConn()
  if (!termId || conn?.kind !== 'ssh' || activeIsFiles() || conn.status !== 'ready') return
  const res = await api.ssh.sendPassword(termId)
  if (!res.ok) toast.error(t('The password was not sent.'), res.error)
  focusPane(termId)
}

/** Sends Ctrl+Alt+Del to the remote computer of the active RDP or VNC tab. */
export function sendCtrlAltDel(): void {
  const termId = activeTermId()
  const conn = activeConn()
  if (!termId || conn?.status !== 'ready') return
  if (conn.kind === 'vnc') {
    vncCtrlAltDel(termId)
    vncFocus(termId)
  }
  if (conn.kind !== 'rdp') return
  rdpCtrlAltDel(termId)
  rdpFocus(termId)
}
