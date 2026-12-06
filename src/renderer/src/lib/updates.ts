import { useEffect } from 'react'
import { UPDATE_CHECK_INTERVAL_MS } from '@shared/update'
import { t } from '@shared/i18n'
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
    title: t('LinTerm {version} is available', { version: u.latest }),
    detail: t('You are using version {version}.', { version: u.current }),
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
    title: t('Look for updates automatically?'),
    message: t(
      'LinTerm can ask GitHub at startup and once a day whether a new version is available, and then shows a notice. Nothing is downloaded or installed, and no data about you or your sessions is sent. You can change this at any time in the settings.'
    ),
    confirmLabel: t('Look for updates'),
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
