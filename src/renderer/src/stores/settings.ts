import { create } from 'zustand'
import { portLabel } from '@shared/serial'
import { DEFAULT_SETTINGS, resolveColor, resolveLogin, type ColorTarget, type Protocol, type SessionColor, type SessionConfig, type Settings } from '@shared/types'
import { resolveLocale, setLocale, type LanguagePref, type Locale } from '@shared/i18n'
import { api } from '@/lib/util'
import { toast } from './toasts'
import { t } from '@shared/i18n'

interface SettingsState {
  settings: Settings
  loaded: boolean
  /** Aufgelöstes Erscheinungsbild (System → hell/dunkel). */
  dark: boolean
  load(): Promise<void>
  update(patch: Partial<Settings>): void
}

const media = window.matchMedia('(prefers-color-scheme: dark)')

function resolveDark(theme: Settings['theme']): boolean {
  return theme === 'dark' || (theme === 'system' && media.matches)
}

let lastNativeTheme: Settings['theme'] | null = null

function applyTheme(dark: boolean, theme?: Settings['theme']): void {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  // Native Titelleiste/Fensterknöpfe mitziehen
  if (theme && theme !== lastNativeTheme) {
    lastNativeTheme = theme
    api.window.setTheme(theme)
  }
}

/** Sprache setzen, bevor neu gerendert wird (die Oberfläche hängt am Schlüssel `useLocale`). */
function applyLanguage(pref: LanguagePref): void {
  const locale = resolveLocale(pref, navigator.language)
  setLocale(locale)
  document.documentElement.lang = locale
}

/** Aktuelle Sprache als Hook – ändert sie sich, wird die Oberfläche neu aufgebaut. */
export function useLocale(): Locale {
  return useSettings((s) => resolveLocale(s.settings.language, navigator.language))
}

let saveTimer: number | undefined
let lastSave: Promise<void> = Promise.resolve()

function saveNow(): Promise<void> {
  window.clearTimeout(saveTimer)
  saveTimer = undefined
  const snapshot = useSettings.getState().settings
  // Sent right away (the main process handles the requests in order), so that it still arrives when the window closes
  const saved = api.settings.save(snapshot).then(
    (r) => {
      if (!r.ok) toast.error(t('Settings could not be saved'), r.error)
    },
    (err: unknown) => toast.error(t('Settings could not be saved'), String(err))
  )
  lastSave = Promise.all([lastSave, saved]).then(() => undefined)
  return lastSave
}

/** Ausstehende Änderungen sofort speichern (z. B. vor dem Verbinden, weil der Main-Prozess sie liest). */
export function flushSettings(): Promise<void> {
  return saveTimer !== undefined ? saveNow() : lastSave
}

export const useSettings = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  dark: resolveDark(DEFAULT_SETTINGS.theme),

  async load() {
    try {
      const settings = await api.settings.load()
      const dark = resolveDark(settings.theme)
      applyTheme(dark, settings.theme)
      applyLanguage(settings.language)
      set({ settings, dark, loaded: true })
    } catch {
      applyTheme(get().dark)
      applyLanguage(get().settings.language)
      set({ loaded: true })
    }
  },

  update(patch) {
    const settings = { ...get().settings, ...patch }
    const dark = resolveDark(settings.theme)
    applyTheme(dark, settings.theme)
    applyLanguage(settings.language)
    set({ settings, dark })
    window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => void saveNow(), 300)
  }
}))

/** Username used for a session; '' if it is requested when connecting. */
export function effectiveUser(username: string, protocol: Protocol, credential?: string): string {
  return resolveLogin(useSettings.getState().settings, { protocol, username, credential }).username
}

/** "user@host", or only "host" while the user is not known yet. `credential`: credential profile of the session */
export function userAtHost(username: string, host: string, protocol: Protocol, credential?: string): string {
  const user = effectiveUser(username, protocol, credential)
  return user ? `${user}@${host}` : host
}

/** What a session connects to, for lists and titles: user and host, the serial port or the command */
export function sessionTarget(c: Pick<SessionConfig, 'protocol' | 'host' | 'username' | 'credential' | 'command'>, userAt = userAtHost): string {
  if (c.protocol === 'command') return c.command ?? ''
  if (c.protocol === 'serial') return portLabel(c.host)
  // The login of these sessions takes place in the terminal or needs no username
  if (c.protocol === 'telnet') return c.host
  return userAt(c.username, c.host, c.protocol, c.credential)
}

/** Hook variant: updates when the credential profiles or defaults change. */
export function useUserAtHost(): (username: string, host: string, protocol: Protocol, credential?: string) => string {
  const credentials = useSettings((s) => s.settings.credentials)
  const sshCredential = useSettings((s) => s.settings.sshCredential)
  const rdpCredential = useSettings((s) => s.settings.rdpCredential)
  return (username, host, protocol, credential) => {
    const user = resolveLogin({ credentials, sshCredential, rdpCredential }, { protocol, username, credential }).username
    return user ? `${user}@${host}` : host
  }
}

/** Hook: color of a session or local terminal, with the default from the settings if it has none of its own */
export function useColor(target: ColorTarget, color: SessionColor | undefined): SessionColor {
  return useSettings((s) => resolveColor(s.settings, target, color))
}

media.addEventListener('change', () => {
  const { settings } = useSettings.getState()
  const dark = resolveDark(settings.theme)
  applyTheme(dark)
  useSettings.setState({ dark })
})

applyTheme(useSettings.getState().dark)
