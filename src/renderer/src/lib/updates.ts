import { useEffect } from 'react'
import { UPDATE_CHECK_INTERVAL_MS } from '@shared/update'
import { t } from '@shared/i18n'
import { appName } from '@/lib/appName'
import { api } from '@/lib/util'
import { confirmDialog } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { toast, useToasts } from '@/stores/toasts'

/** Version the user was already told about in this app session (no repeated notices every day) */
let notified: string | null = null

/**
 * Looks for a new version and shows a notice with a download link.
 * `manual`: started by the user → also report "up to date" and errors; automatic checks stay silent then.
 */
export async function checkForUpdates(manual: boolean): Promise<void> {
  let r
  try {
    r = await api.app.checkUpdate()
  } catch (err) {
    r = { ok: false as const, error: String(err) }
  }
  if (!r.ok) {
    if (manual) toast.error(t('Update check failed'), r.error)
    return
  }
  const u = r.value
  if (!u.available) {
    if (manual) toast.success(t('LinTerm is up to date'), t('Version {version}', { version: u.current }))
    return
  }
  if (!manual && notified === u.latest) return
  notified = u.latest
  useToasts.getState().push({
    kind: 'info',
    title: t('{name} {version} is available', { name: appName, version: u.latest }),
    detail: t('Installed version: {version}', { version: u.current }),
    action: { label: t('Download'), run: () => void api.app.openExternal(u.url) },
    // stays until the user closes it
    timeout: 0
  })
}

let asking = false

/** Asks once whether LinTerm may look for updates (first start, or first start after updating to this version). */
async function askOnce(): Promise<void> {
  // React runs effects twice in development (StrictMode) – ask only once
  if (asking) return
  asking = true
  const ok = await confirmDialog({
    title: t('Enable automatic update checks?'),
    message: t(
      'LinTerm can check GitHub for new versions at startup and once a day, and notify you when an update is available. Updates are never downloaded or installed automatically, and no personal or session data is transmitted. You can change this setting at any time.'
    ),
    confirmLabel: t('Enable'),
    cancelLabel: t('Not now')
  })
  useSettings.getState().update({ updateCheck: ok ? 'on' : 'off' })
}

/**
 * First-start question and the automatic check (at startup and once a day) while the setting is on.
 * `ready`: settings are loaded (before that, `updateCheck` is only the default value).
 */
export function useUpdateCheck(ready: boolean): void {
  const mode = useSettings((s) => s.settings.updateCheck)
  useEffect(() => {
    if (!ready) return
    if (mode === 'ask') {
      void askOnce()
      return
    }
    if (mode !== 'on') return
    void checkForUpdates(false)
    const timer = window.setInterval(() => void checkForUpdates(false), UPDATE_CHECK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [ready, mode])
}
