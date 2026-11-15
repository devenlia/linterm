import { create } from 'zustand'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types'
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
  lastSave = lastSave.then(async () => {
    try {
      const r = await api.settings.save(snapshot)
      if (!r.ok) toast.error(t('Settings could not be saved'), r.error)
    } catch (err) {
      toast.error(t('Settings could not be saved'), String(err))
    }
  })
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

/** Benutzername, der für eine Session verwendet wird ('' = wird beim Verbinden gefragt). */
export function effectiveUser(username: string): string {
  return username.trim() || useSettings.getState().settings.defaultUsername.trim()
}

/** „benutzer@host“ bzw. nur „host“, wenn noch kein Benutzer feststeht. */
export function userAtHost(username: string, host: string): string {
  const user = effectiveUser(username)
  return user ? `${user}@${host}` : host
}

/** Hook-Variante (aktualisiert sich, wenn der Standard geändert wird). */
export function useUserAtHost(): (username: string, host: string) => string {
  const def = useSettings((s) => s.settings.defaultUsername)
  return (username: string, host: string) => {
    const user = username.trim() || def.trim()
    return user ? `${user}@${host}` : host
  }
}

media.addEventListener('change', () => {
  const { settings } = useSettings.getState()
  const dark = resolveDark(settings.theme)
  applyTheme(dark)
  useSettings.setState({ dark })
})

applyTheme(useSettings.getState().dark)
