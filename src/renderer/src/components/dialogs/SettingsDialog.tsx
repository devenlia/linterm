import { CheckCircle2, ChevronRight, FilePlus, FolderOpen, Info, KeyRound, Lock, Minus, Plus, RefreshCw, Search, Settings2, ShieldAlert, ShieldCheck, Trash2, UserRoundKey, Users, X, XCircle, Zap } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { newId } from '@shared/tree'
import {
  agentKeySecretId,
  CREDENTIAL_PROFILES_MAX,
  credentialLabel,
  credentialSecretId,
  defaultUsernameFor,
  TERMINAL_THEMES,
  TREE_SORTS,
  type AgentKey,
  type AgentStatus,
  type CredentialProfile,
  type PublicKeyInfo,
  loginProtocol,
  type LoginProtocol,
  type Settings,
  type TerminalThemeName
} from '@shared/types'
import { allSessions } from '@shared/tree'
import { EDITOR_COMMAND_MAX, EDITOR_PRESETS, isValidEditorCommand, SYSTEM_EDITOR } from '@shared/editor'
import {
  BUNDLED_FONT,
  cleanFontFamily,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  fontChoices,
  LETTER_SPACING_MAX,
  LETTER_SPACING_MIN,
  LINE_HEIGHTS,
  MIN_CONTRAST_RATIOS,
  terminalFontStack,
  UI_SCALES,
  type InstalledFont
} from '@shared/fonts'
import {
  SETTINGS_GROUPS,
  SETTINGS_ITEMS,
  SETTINGS_PAGES,
  SETTINGS_SECTIONS,
  availableSettings,
  searchSettings,
  type SettingsItem,
  type SettingsItemId,
  type SettingsPageId,
  type SettingsSectionId
} from '@shared/settingsIndex'
import { DEFAULT_LOG_FILE_NAME, isValidLogFileName, LOG_FILE_NAME_MAX, LOG_SIZE_LIMITS, type SessionLogFormat } from '@shared/sessionLog'
import { SHARED_SOURCES_MAX, sharedIdPrefix } from '@shared/sharedSessions'
import type { LogLevelSetting } from '@shared/appLog'
import { appName } from '@/lib/appName'
import { loadPublicKey } from '@/lib/sshKeys'
import { installedFonts } from '@/lib/localFonts'
import { TERMINAL_THEME_LABEL } from '@/lib/terminalThemes'
import { api, cn, isMac, shortcutLabel } from '@/lib/util'
import { confirmDialog, textDialog, useDialogs } from '@/stores/dialogs'
import { useActions } from '@/stores/actions'
import { useLocalShells } from '@/stores/localShells'
import { useSessions } from '@/stores/sessions'
import { useShared } from '@/stores/shared'
import { useBlocked, usePolicy } from '@/stores/policy'
import { useSettings } from '@/stores/settings'
import { useVault } from '@/stores/vault'
import { toast } from '@/stores/toasts'
import { checkForUpdates } from '@/lib/updates'
import { CredentialProfileDialog } from './CredentialProfileDialog'
import { GenerateKeyDialog, PublicKeyDialog } from './SshKeyDialogs'
import { RdpTokenFormatEditor } from './RdpTokenFormatEditor'
import { ColorPicker } from '../ui/ColorPicker'
import { Button, IconButton, Input, Modal, Segmented, Select, Switch } from '../ui'
import { formatNumber, t, type LanguagePref } from '@shared/i18n'

/* ------------------------------------------------------------------ */
/* Building blocks: labels come from the settings index, and while    */
/* searching, everything that does not match is hidden.               */
/* ------------------------------------------------------------------ */

/** Settings that match the search, or null when not searching */
const SearchContext = createContext<Set<SettingsItemId> | null>(null)

const ITEMS = SETTINGS_ITEMS as Record<SettingsItemId, SettingsItem>
const available = availableSettings(api.missing)
const itemIds = (Object.keys(ITEMS) as SettingsItemId[]).filter((id) => available.has(id))

function useVisible(id: SettingsItemId): boolean {
  const found = useContext(SearchContext)
  return available.has(id) && (!found || found.has(id))
}

function sectionHasMatch(found: Set<SettingsItemId>, section: SettingsSectionId, advanced?: boolean): boolean {
  return itemIds.some((id) => ITEMS[id].section === section && (advanced === undefined || !!ITEMS[id].advanced === advanced) && found.has(id))
}

function pageHasMatch(found: Set<SettingsItemId>, page: SettingsPageId): boolean {
  return itemIds.some((id) => SETTINGS_SECTIONS[ITEMS[id].section].page === page && found.has(id))
}

/** Pages with at least one setting */
const PAGES_SHOWN = SETTINGS_PAGES.filter((p) => itemIds.some((id) => SETTINGS_SECTIONS[ITEMS[id].section].page === p.id))

const pageLabel = (page: SettingsPageId): string => t(SETTINGS_PAGES.find((p) => p.id === page)?.label ?? page)

function Section({ id, description, children }: { id: SettingsSectionId; description?: ReactNode; children: ReactNode }) {
  const found = useContext(SearchContext)
  if (!sectionHasMatch(found ?? available, id)) return null
  const section = SETTINGS_SECTIONS[id]
  return (
    <section className="mb-4" data-testid={`settings-section-${id}`}>
      <h3 className="mb-1.5 border-l-2 border-accent pl-1.5 text-xs font-semibold text-fg-2">
        {found && <span className="font-normal text-fg-3">{pageLabel(section.page)} › </span>}
        {t(section.label)}
      </h3>
      {description && <p className="mb-1.5 text-xs text-fg-3">{description}</p>}
      <div className="rounded-lg bg-window px-3 py-1.5">{children}</div>
    </section>
  )
}

/** Shows its children unless a search is active that does not match the setting */
function Item({ id, children }: { id: SettingsItemId; children: ReactNode }) {
  return useVisible(id) ? <>{children}</> : null
}

/** The setting has a fixed value from an administrator */
function useManaged(id: SettingsItemId): boolean {
  return usePolicy((s) => Object.hasOwn(s.settings, id))
}

function ManagedHint() {
  return (
    <span className="flex items-center gap-1 text-xs text-fg-3" data-testid="managed-hint">
      <Lock size={11} className="shrink-0" /> {t('Set by your administrator.')}
    </span>
  )
}

function Row({ id, label, hint, children }: { id: SettingsItemId; label?: string; hint?: string; children: ReactNode }) {
  const visible = useVisible(id)
  const managed = useManaged(id)
  if (!visible) return null
  const item = ITEMS[id]
  const shownHint = hint ?? (item.hint && t(item.hint))
  return (
    <div className="flex items-center justify-between gap-4 py-1.5" data-setting={id}>
      <span className="flex min-w-0 flex-col">
        <span className="text-[13px]">{label ?? t(item.label)}</span>
        {shownHint && <span className="text-xs wrap-anywhere text-fg-3">{shownHint}</span>}
        {managed && <ManagedHint />}
      </span>
      {/* A long value, e.g. the path of a shell, must not push the label out of the row */}
      <fieldset disabled={managed} className={cn('flex max-w-3/5 min-w-0 shrink-0 items-center', managed && 'opacity-50')}>
        {children}
      </fieldset>
    </div>
  )
}

function SettingSwitch({
  id,
  checked,
  onChange,
  description
}: {
  id: SettingsItemId
  checked: boolean
  onChange: (v: boolean) => void
  description?: string
}) {
  const visible = useVisible(id)
  const managed = useManaged(id)
  if (!visible) return null
  const item = ITEMS[id]
  return (
    <>
      <Switch label={t(item.label)} description={description ?? (item.hint && t(item.hint))} checked={checked} onChange={onChange} disabled={managed} />
      {managed && <ManagedHint />}
    </>
  )
}

/** Sections whose "Advanced" part is open; kept while the app runs */
const openAdvanced = new Set<SettingsSectionId>()

/** Collapsed part of a section for settings that are rarely changed; opens by itself for search results */
function Advanced({ section, children }: { section: SettingsSectionId; children: ReactNode }) {
  const found = useContext(SearchContext)
  const [open, setOpen] = useState(() => openAdvanced.has(section))
  if (found && !sectionHasMatch(found, section, true)) return null
  const names = itemIds.filter((id) => ITEMS[id].section === section && ITEMS[id].advanced).map((id) => t(ITEMS[id].label))
  const expanded = open || !!found
  return (
    <div className="border-t border-line">
      {!found && (
        <button
          type="button"
          aria-expanded={open}
          data-testid={`settings-advanced-${section}`}
          className="flex w-full items-center gap-1.5 py-2 text-left text-xs text-fg-2 hover:text-fg"
          onClick={() => {
            if (open) openAdvanced.delete(section)
            else openAdvanced.add(section)
            setOpen(!open)
          }}
        >
          <ChevronRight size={13} className={cn('shrink-0 transition-transform', open && 'rotate-90')} />
          {t('Advanced')}
          {!open && <span className="truncate text-fg-3">· {names.join(', ')}</span>}
        </button>
      )}
      {expanded && <div className="pb-1">{children}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ */

const PAGES: Record<SettingsPageId, () => ReactNode> = {
  general: GeneralPage,
  appearance: AppearancePage,
  security: SecurityPage,
  terminal: TerminalPage,
  credentials: CredentialsPage,
  ssh: SshPage,
  rdp: RdpPage,
  files: FilesPage,
  actions: ActionsPage,
  logging: LoggingPage,
  sharing: SharingPage
}

export function SettingsDialog() {
  const open = useDialogs((s) => s.settingsOpen)
  const page = useDialogs((s) => s.settingsTab)
  const setOpen = useDialogs((s) => s.setSettingsOpen)
  const [version, setVersion] = useState('')
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Cheap enough to run on every render, which also picks up a change of the language
  const found = searchSettings(query, t)

  useEffect(() => {
    if (!open) return
    void api.app.version().then(setVersion)
    setQuery('')
    const onKey = (e: KeyboardEvent): void => {
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    // Capture phase: on macOS, ⌘F is also the global terminal search shortcut, whose capture
    // listener stops the event before it would reach a bubbling listener here
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [page, query])

  const goTo = (id: SettingsPageId): void => {
    setQuery('')
    useDialogs.setState({ settingsTab: id })
  }
  const Page = PAGES[page]

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title={t('Settings')}
      width={820}
      height={640}
      flush
      noInitialFocus
      footer={
        <>
          <span className="mr-auto text-xs text-fg-3">
            {appName} {version} ·{' '}
            <button type="button" className="hover:text-fg hover:underline" onClick={() => void api.app.openExternal('https://devenlia.com')}>
              devenlia.com
            </button>
          </span>
          <Button variant="primary" onClick={() => setOpen(false)}>
            {t('Done')}
          </Button>
        </>
      }
    >
      <nav className="flex w-52 shrink-0 flex-col gap-px overflow-y-auto border-t border-r border-line bg-window px-2 py-2.5" aria-label={t('Settings')}>
        <div className="relative mb-1.5">
          <Search size={13} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-fg-3" />
          <Input
            ref={searchRef}
            value={query}
            placeholder={t('Search …')}
            aria-label={t('Search settings')}
            data-testid="settings-search"
            data-clear-on-escape
            className="w-full pr-7 pl-7"
            maxLength={100}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) setQuery('')
            }}
          />
          {query && (
            <button
              type="button"
              aria-label={t('Clear search')}
              className="absolute top-1/2 right-1.5 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
              onClick={() => {
                setQuery('')
                searchRef.current?.focus()
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
        {SETTINGS_GROUPS.filter((group) => PAGES_SHOWN.some((p) => p.group === group.id)).map((group) => (
          <div key={group.id} className="flex flex-col gap-px">
            <div className="px-2 pt-2.5 pb-1 text-[10.5px] font-medium tracking-wide text-fg-3 uppercase">{t(group.label)}</div>
            {PAGES_SHOWN.filter((navPage) => navPage.group === group.id).map((navPage) => {
              const current = !found && navPage.id === page
              const dimmed = found && !pageHasMatch(found, navPage.id)
              return (
                <button
                  key={navPage.id}
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  data-testid={`settings-nav-${navPage.id}`}
                  onClick={() => goTo(navPage.id)}
                  className={cn(
                    'rounded-md px-2 py-1.5 text-left text-[13px]',
                    current ? 'bg-selected text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg',
                    dimmed && 'opacity-50'
                  )}
                >
                  {t(navPage.label)}
                </button>
              )
            })}
          </div>
        ))}
      </nav>
      <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto border-t border-line px-5 pt-4 pb-2" data-testid="settings-page" data-page={found ? 'search' : page}>
        <SearchContext.Provider value={found}>
          {found ? (
            !PAGES_SHOWN.some((p) => pageHasMatch(found, p.id)) ? (
              <p className="py-8 text-center text-[13px] text-fg-3" data-testid="settings-no-results">
                {t('No settings match “{query}”.', { query: query.trim() })}
              </p>
            ) : (
              PAGES_SHOWN.filter((p) => pageHasMatch(found, p.id)).map((p) => {
                const Result = PAGES[p.id]
                return <Result key={p.id} />
              })
            )
          ) : (
            <>
              <h2 className="mb-3 text-[15px] font-semibold">{pageLabel(page)}</h2>
              <Page />
            </>
          )}
        </SearchContext.Provider>
      </div>
    </Modal>
  )
}

function useSet(): <K extends keyof Settings>(key: K, value: Settings[K]) => void {
  const update = useSettings((s) => s.update)
  return (key, value) => update({ [key]: value } as Partial<Settings>)
}

/* ------------------------------------------------------------------ */

function GeneralPage() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const updatesOff = usePolicy((s) => s.settings.updateCheck === 'off')

  return (
    <>
      <Section id="language">
        <Row id="language">
          <Select value={settings.language} onChange={(e) => set('language', e.target.value as LanguagePref)} className="w-44" data-testid="language">
            <option value="system">{t('System language')}</option>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </Select>
        </Row>
      </Section>
      <Section id="startup">
        <Row
          id="restoreTabs"
          hint={
            settings.restoreTabs === 'off'
              ? t('LinTerm starts without open tabs.')
              : settings.restoreTabs === 'pinned'
                ? t('Opens the tabs that were pinned when LinTerm was closed. SSH and RDP tabs connect when you press Enter in them.')
                : t('Opens all tabs that were open when LinTerm was closed. SSH and RDP tabs connect when you press Enter in them.')
          }
        >
          <Segmented
            value={settings.restoreTabs}
            onChange={(v) => set('restoreTabs', v)}
            options={[
              { value: 'all', label: <span data-testid="restore-all">{t('All')}</span> },
              { value: 'pinned', label: <span data-testid="restore-pinned">{t('Pinned')}</span> },
              { value: 'off', label: <span data-testid="restore-off">{t('Off')}</span> }
            ]}
          />
        </Row>
      </Section>
      <Section id="confirmations">
        <SettingSwitch id="confirmCloseConnected" checked={settings.confirmCloseConnected} onChange={(v) => set('confirmCloseConnected', v)} />
        <SettingSwitch id="confirmQuit" checked={settings.confirmQuit} onChange={(v) => set('confirmQuit', v)} />
      </Section>
      <Section id="statusBar">
        <SettingSwitch id="showHostStats" checked={settings.showHostStats} onChange={(v) => set('showHostStats', v)} />
      </Section>
      <Section id="updates">
        <SettingSwitch id="updateCheck" checked={settings.updateCheck === 'on'} onChange={(v) => set('updateCheck', v ? 'on' : 'off')} />
        <Row id="updateNow">
          <Button
            size="sm"
            disabled={checkingUpdate || updatesOff}
            data-testid="update-check-now"
            onClick={() => {
              setCheckingUpdate(true)
              void checkForUpdates(true).finally(() => setCheckingUpdate(false))
            }}
          >
            <RefreshCw size={13} className={cn(checkingUpdate && 'animate-spin')} />
            {t('Check now')}
          </Button>
        </Row>
      </Section>
    </>
  )
}

function AppearancePage() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  return (
    <>
      <Section id="theme">
        <Row id="theme">
          <Segmented
            value={settings.theme}
            onChange={(v) => set('theme', v)}
            options={[
              { value: 'system', label: t('System') },
              { value: 'light', label: t('Light') },
              { value: 'dark', label: t('Dark') }
            ]}
          />
        </Row>
        <Row id="uiScale">
          <Select value={settings.uiScale} onChange={(e) => set('uiScale', Number(e.target.value))} className="w-44" data-testid="ui-scale">
            {(UI_SCALES.includes(settings.uiScale as (typeof UI_SCALES)[number]) ? UI_SCALES : [...UI_SCALES, settings.uiScale].sort((a, b) => a - b)).map(
              (v) => (
                <option key={v} value={v}>
                  {formatNumber(v)} %
                </option>
              )
            )}
          </Select>
        </Row>
      </Section>
      <Section id="tabs">
        <Row id="tabStyle" hint={settings.tabStyle === 'tabs' ? t('Tabs side by side in each group') : t('Compact menu at the top left of each group')}>
          <Segmented
            value={settings.tabStyle}
            onChange={(v) => set('tabStyle', v)}
            options={[
              { value: 'tabs', label: t('Tabs') },
              { value: 'menu', label: t('Menu') }
            ]}
          />
        </Row>
        {settings.tabStyle === 'tabs' && (
          <Row
            id="tabOverflow"
            hint={
              settings.tabOverflow === 'scroll'
                ? t('Scroll the tab bar with the arrow buttons or the mouse wheel')
                : t('The remaining tabs are in a list at the end of the tab bar')
            }
          >
            <Segmented
              value={settings.tabOverflow}
              onChange={(v) => set('tabOverflow', v)}
              options={[
                { value: 'scroll', label: t('Scroll') },
                { value: 'menu', label: t('Drop-down list') }
              ]}
            />
          </Row>
        )}
      </Section>
      <Section id="defaultColors" description={t('Used for sessions without a color of their own. Telnet and serial sessions use the color of SSH, VNC sessions the color of RDP, and commands the color of the local terminal.')}>
        {(['sshColor', 'sftpColor', 'rdpColor', 'localColor'] as const).map((id) => (
          <Row key={id} id={id}>
            <ColorPicker label={t(ITEMS[id].label)} size={16} value={settings[id]} onChange={(c) => c && set(id, c)} />
          </Row>
        ))}
      </Section>
      <Section id="sessionList">
        <Row id="sessionTreeSort">
          <Select
            className="w-56"
            data-testid="session-tree-sort"
            value={settings.sessionTreeSort}
            onChange={(e) => set('sessionTreeSort', TREE_SORTS.find((v) => v === e.target.value) ?? 'name-sessions-first')}
          >
            <option value="name-sessions-first">{t('By name, sessions first')}</option>
            <option value="name-folders-first">{t('By name, folders first')}</option>
            <option value="manual">{t('Manual order')}</option>
          </Select>
        </Row>
      </Section>
    </>
  )
}

function SecurityPage() {
  return <PasswordsSection />
}

/* ------------------------------------------------------------------ */

const AUTO_LOCK_MINUTES = [0, 5, 15, 30, 60, 240]

/** Times to choose from: up to the limit of the administrator, and the current value */
function autoLockChoices(current: number, max: number | undefined): number[] {
  if (max === undefined) return AUTO_LOCK_MINUTES
  const allowed = AUTO_LOCK_MINUTES.filter((m) => m > 0 && m <= max)
  return [...new Set([...allowed, max, current])].sort((a, b) => a - b)
}

/** How saved passwords are stored, for users who want to verify it */
function StorageDetails({ keyring, backend }: { keyring: boolean; backend: string }) {
  return (
    <div className="mb-1.5 flex flex-col gap-1.5 rounded-md border border-line px-3 py-2 text-xs text-fg-2" data-testid="vault-details">
      <p>{t('Saved passwords, passphrases and sudo passwords are stored in the file secrets.json in the LinTerm user data folder.')}</p>
      <p>{t('Each value is encrypted with AES-256-GCM using a random 256-bit data key. The data key is encrypted with a key that is derived from the master password with scrypt (N = 2^17, r = 8, p = 1). The master password itself is not stored.')}</p>
      <p>
        {keyring
          ? t('The encrypted data key is additionally encrypted with the keyring of the operating system ({backend}), so the file cannot be decrypted with another user account or on another computer.', { backend })
          : t('No keyring of the operating system is available. Only the master password protects the data key.')}
      </p>
      <p>{t('After unlocking, the data key stays in the memory of the LinTerm main process until the passwords are locked or LinTerm quits. Saved passwords are not passed to the user interface, with one exception: the RDP login runs in the user interface, so the RDP password is passed there for the connection.')}</p>
      <p>{t('A forgotten master password cannot be recovered.')}</p>
    </div>
  )
}

function PasswordsSection() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const status = useVault((s) => s.status)
  const openForm = useVault((s) => s.openForm)
  useEffect(() => {
    void useVault.getState().refresh()
  }, [])
  const state = status?.state
  const savingOff = useBlocked('savedPasswords')
  const maxAutoLock = usePolicy((s) => s.maxAutoLockMinutes)
  const [details, setDetails] = useState(false)

  const reset = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: t('Delete saved passwords?'),
      message: t('The master password and all saved passwords, passphrases and sudo passwords will be deleted. This cannot be undone.'),
      confirmLabel: t('Delete saved passwords'),
      danger: true
    })
    if (!ok) return
    const r = await api.vault.reset()
    if (!r.ok) toast.error(t('The saved passwords could not be deleted'), r.error)
    await useVault.getState().refresh()
  }

  return (
    <Section id="passwords">
      <Item id="masterPassword">
        <div className="flex items-start gap-2.5 py-1.5" data-testid="vault-state" data-state={state ?? ''}>
          {state === 'unreadable' ? (
            <ShieldAlert size={18} className="mt-0.5 shrink-0 text-warning" />
          ) : state === 'off' ? (
            <KeyRound size={18} className="mt-0.5 shrink-0 text-fg-3" />
          ) : (
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-success" />
          )}
          <div className="text-[13px]">
            {state === 'off' && t('No master password is set. Set a master password to save passwords.')}
            {state === 'locked' && t('Saved passwords are encrypted with the master password and locked.')}
            {state === 'unlocked' && t('Saved passwords are encrypted with the master password and unlocked.')}
            {state === 'unreadable' &&
              t('The saved passwords cannot be decrypted because the keyring of the operating system that additionally protects them is not available.')}
            {savingOff && (
              <div className="text-xs text-fg-3" data-testid="passwords-off">
                {t('Saving passwords was turned off by your administrator. Passwords that are already saved are not used.')}
              </div>
            )}
            {status && state !== 'off' && (
              <div className="text-xs text-fg-3">
                {status.keyring
                  ? t('Additionally protected by the keyring of the operating system ({backend}).', { backend: status.backend })
                  : t('Not additionally protected by a keyring of the operating system.')}
              </div>
            )}
            {status && state === 'off' && status.legacy > 0 && (
              <div className="text-xs text-warning">
                {t('Passwords that an earlier version saved for {n} sessions or keys will be encrypted with the master password.', { n: status.legacy })}
              </div>
            )}
          </div>
          <IconButton
            label={t('How saved passwords are stored')}
            active={details}
            onClick={() => setDetails((v) => !v)}
            className="ml-auto"
            data-testid="vault-details-toggle"
          >
            <Info size={15} />
          </IconButton>
        </div>
        {details && status && <StorageDetails keyring={state === 'off' ? status.backend !== 'none' : status.keyring} backend={status.backend} />}
        <div className="flex flex-wrap justify-end gap-2 py-1.5">
          {state === 'off' && !savingOff && (
            <Button size="sm" onClick={() => openForm('setup')} data-testid="vault-setup">
              {t('Set master password …')}
            </Button>
          )}
          {(state === 'locked' || state === 'unlocked') && (
            <Button size="sm" onClick={() => openForm('change')} data-testid="vault-change">
              {t('Change master password …')}
            </Button>
          )}
          {state === 'unlocked' && (
            <Button size="sm" onClick={() => void api.vault.lock().then(() => useVault.getState().refresh())} data-testid="vault-lock">
              <Lock size={13} /> {t('Lock now')}
            </Button>
          )}
          {state && (state !== 'off' || (status?.legacy ?? 0) > 0) && (
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => void reset()} data-testid="vault-reset">
              <Trash2 size={13} /> {t('Delete saved passwords …')}
            </Button>
          )}
        </div>
      </Item>
      {state !== 'off' && (
        <SettingSwitch id="masterPasswordAtStart" checked={settings.masterPasswordAtStart} onChange={(v) => set('masterPasswordAtStart', v)} />
      )}
      {state !== 'off' && (
        <Row id="masterPasswordAutoLock">
          <Select
            value={settings.masterPasswordAutoLock}
            onChange={(e) => set('masterPasswordAutoLock', Number(e.target.value))}
            className="w-44"
            data-testid="vault-autolock"
          >
            {autoLockChoices(settings.masterPasswordAutoLock, maxAutoLock).map((m) => (
              <option key={m} value={m}>
                {m === 0 ? t('Only when LinTerm quits') : m < 60 ? t('After {n} minutes', { n: m }) : t('After {n} hours', { n: m / 60 })}
              </option>
            ))}
          </Select>
        </Row>
      )}
    </Section>
  )
}

/* ------------------------------------------------------------------ */

function TerminalPage() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()

  return (
    <>
      <Section id="font">
        <Row id="terminalTheme">
          <Select
            value={settings.terminalTheme}
            onChange={(e) => set('terminalTheme', e.target.value as TerminalThemeName)}
            className="w-64"
            data-testid="terminal-theme"
          >
            {TERMINAL_THEMES.map((name) => (
              <option key={name} value={name}>
                {t(TERMINAL_THEME_LABEL[name])}
              </option>
            ))}
          </Select>
        </Row>
        <FontRow />
        <Row
          id="fontSize"
          hint={t('In the terminal, also with {keys} or the mouse wheel while holding {mod}.', {
            keys: isMac ? '⌘+ / ⌘− / ⌘0' : `${t('Ctrl')}++ / ${t('Ctrl')}+− / ${t('Ctrl')}+0`,
            mod: t('Ctrl')
          })}
        >
          <Stepper
            value={settings.fontSize}
            label={`${settings.fontSize} pt`}
            min={FONT_SIZE_MIN}
            max={FONT_SIZE_MAX}
            onChange={(v) => set('fontSize', v)}
            testId="font-size"
          />
        </Row>
        <Advanced section="font">
          <Row id="lineHeight">
            <Select value={settings.lineHeight} onChange={(e) => set('lineHeight', Number(e.target.value))} className="w-28" data-testid="line-height">
              {(LINE_HEIGHTS.includes(settings.lineHeight as (typeof LINE_HEIGHTS)[number])
                ? LINE_HEIGHTS
                : [...LINE_HEIGHTS, settings.lineHeight].sort((a, b) => a - b)
              ).map((v) => (
                <option key={v} value={v}>
                  {formatNumber(v, v === 1.75 ? 2 : 1)}
                </option>
              ))}
            </Select>
          </Row>
          <Row id="letterSpacing">
            <Stepper
              value={settings.letterSpacing}
              label={`${formatNumber(settings.letterSpacing)} px`}
              min={LETTER_SPACING_MIN}
              max={LETTER_SPACING_MAX}
              onChange={(v) => set('letterSpacing', v)}
              testId="letter-spacing"
            />
          </Row>
          <Row id="minimumContrastRatio">
            <Select
              value={settings.minimumContrastRatio}
              onChange={(e) => set('minimumContrastRatio', Number(e.target.value))}
              className="w-44"
              data-testid="minimum-contrast"
            >
              {MIN_CONTRAST_RATIOS.map((v) => (
                <option key={v} value={v}>
                  {v === 1 ? t('Off') : t('{ratio}:1', { ratio: formatNumber(v, Number.isInteger(v) ? 0 : 1) })}
                </option>
              ))}
              {!MIN_CONTRAST_RATIOS.includes(settings.minimumContrastRatio as (typeof MIN_CONTRAST_RATIOS)[number]) && (
                <option value={settings.minimumContrastRatio}>
                  {t('{ratio}:1', { ratio: formatNumber(settings.minimumContrastRatio, Number.isInteger(settings.minimumContrastRatio) ? 0 : 1) })}
                </option>
              )}
            </Select>
          </Row>
        </Advanced>
      </Section>
      <Section id="cursor">
        <Row id="cursorStyle">
          <Segmented
            value={settings.cursorStyle}
            onChange={(v) => set('cursorStyle', v)}
            options={[
              { value: 'block', label: t('Block') },
              { value: 'bar', label: t('Bar') },
              { value: 'underline', label: t('Underline') }
            ]}
          />
        </Row>
        <SettingSwitch id="cursorBlink" checked={settings.cursorBlink} onChange={(v) => set('cursorBlink', v)} />
      </Section>
      <Section
        id="mouse"
        description={
          isMac
            ? t('Programs that use the mouse, for example vim or tmux, receive left clicks. Hold Option while dragging to select text in them.')
            : t('Programs that use the mouse, for example vim or tmux, receive left clicks. Hold Shift while dragging to select text in them.')
        }
      >
        <Row id="rightClickAction" hint={settings.rightClickAction === 'paste' ? t('Right click pastes directly') : t('Copy, paste, search, split …')}>
          <Segmented
            value={settings.rightClickAction}
            onChange={(v) => set('rightClickAction', v)}
            options={[
              { value: 'menu', label: t('Context menu') },
              { value: 'paste', label: t('Paste') }
            ]}
          />
        </Row>
        <SettingSwitch id="copyOnSelect" checked={settings.copyOnSelect} onChange={(v) => set('copyOnSelect', v)} />
        <SettingSwitch
          id="middleClickPaste"
          description={api.platform === 'linux' ? t('Pastes the most recently selected text, as is standard in Linux terminals') : t('Pastes the clipboard content')}
          checked={settings.middleClickPaste}
          onChange={(v) => set('middleClickPaste', v)}
        />
      </Section>
      <Section id="tabHeader">
        <SettingSwitch id="showTabHeader" checked={settings.showTabHeader} onChange={(v) => set('showTabHeader', v)} />
      </Section>
      <Section id="scrollback">
        <Row id="scrollback">
          <Select value={String(settings.scrollback)} onChange={(e) => set('scrollback', Number(e.target.value))} className="w-32">
            {[1000, 5000, 10000, 50000, 100000].map((n) => (
              <option key={n} value={n}>
                {formatNumber(n)}
              </option>
            ))}
          </Select>
        </Row>
      </Section>
      <LocalShellSection />
      <SerialPortsSection />
    </>
  )
}

/** Number with smaller and larger buttons */
function Stepper({
  value,
  label,
  min,
  max,
  onChange,
  testId
}: {
  value: number
  label: string
  min: number
  max: number
  onChange: (v: number) => void
  testId: string
}) {
  return (
    <div className="flex items-center gap-1" data-testid={testId}>
      <Button size="sm" aria-label={t('Smaller')} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus size={12} />
      </Button>
      <span className="w-12 text-center text-[13px] tabular-nums">{label}</span>
      <Button size="sm" aria-label={t('Larger')} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus size={12} />
      </Button>
    </div>
  )
}

const CUSTOM_EDITOR = '\u0000custom'

/** File browser: where it is shown, what a double-click on a file does, which terminal editor opens files, sudo mode. */
function FilesPage() {
  const position = useSettings((s) => s.settings.sftpPosition)
  const sudoWarning = useSettings((s) => s.settings.sudoWarning)
  const fileAction = useSettings((s) => s.settings.sftpFileAction)
  const editor = useSettings((s) => s.settings.terminalEditor)
  const localEditor = useSettings((s) => s.settings.localEditor)
  const localPane = useSettings((s) => s.settings.filesLocalPane)
  const set = useSet()
  const preset = editor === SYSTEM_EDITOR || (EDITOR_PRESETS as readonly string[]).includes(editor)
  const [custom, setCustom] = useState(false)
  const [draft, setDraft] = useState(preset ? '' : editor)
  const showCustom = custom || !preset
  const draftValid = isValidEditorCommand(draft)
  const saveDraft = (): void => {
    if (draftValid) set('terminalEditor', draft.trim())
  }

  return (
    <>
      <Section id="filesLayout">
        <Row id="sftpPosition" hint={t('In the sidebar, the file browser replaces the session list. Switch between them at the top of the sidebar.')}>
          <Segmented
            value={position}
            onChange={(v) => set('sftpPosition', v)}
            options={[
              { value: 'right', label: <span data-testid="sftp-position-right">{t('Right')}</span> },
              { value: 'sidebar', label: <span data-testid="sftp-position-sidebar">{t('Sidebar')}</span> }
            ]}
          />
        </Row>
        <SettingSwitch id="filesLocalPane" checked={localPane} onChange={(v) => set('filesLocalPane', v)} />
      </Section>
      <Section id="filesOpen">
        <Row id="sftpFileAction">
          <Select
            className="w-48"
            data-testid="sftp-file-action"
            value={fileAction}
            onChange={(e) => set('sftpFileAction', e.target.value as Settings['sftpFileAction'])}
          >
            <option value="editor">{t('Open in terminal editor')}</option>
            <option value="local">{t('Edit in local program')}</option>
            <option value="download">{t('Download')}</option>
          </Select>
        </Row>
        <Row id="localEditor" hint={localEditor || undefined}>
          <Select
            className="w-48"
            data-testid="local-editor"
            value={localEditor ? 'program' : ''}
            onChange={async (e) => {
              if (!e.target.value) return set('localEditor', '')
              const program = await api.localFiles.pickProgram()
              if (program) set('localEditor', program)
            }}
          >
            <option value="">{t('Default text editor')}</option>
            {localEditor && <option value="program">{localEditor.split(/[\\/]/).pop()}</option>}
            <option value="select">{t('Select program …')}</option>
          </Select>
        </Row>
        <Row id="terminalEditor">
          <Select
            className="w-48"
            data-testid="terminal-editor"
            value={showCustom ? CUSTOM_EDITOR : editor}
            onChange={(e) => {
              if (e.target.value === CUSTOM_EDITOR) {
                setCustom(true)
                return
              }
              setCustom(false)
              set('terminalEditor', e.target.value)
            }}
          >
            {EDITOR_PRESETS.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
            <option value={SYSTEM_EDITOR}>{t('Default editor of the host')}</option>
            <option value={CUSTOM_EDITOR}>{t('Custom command')}</option>
          </Select>
        </Row>
        {showCustom && (
          <Row
            id="terminalEditor"
            label={t('Editor command')}
            hint={draft.trim() && !draftValid ? t('Enter a command on a single line.') : t('The path of the file is added at the end of the command, for example vim -R.')}
          >
            <Input
              className="w-48"
              data-testid="terminal-editor-custom"
              value={draft}
              maxLength={EDITOR_COMMAND_MAX}
              placeholder="micro"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={saveDraft}
              onKeyDown={(e) => e.key === 'Enter' && saveDraft()}
            />
          </Row>
        )}
      </Section>
      <Section id="sudo">
        <SettingSwitch id="sudoWarning" checked={sudoWarning} onChange={(v) => set('sudoWarning', v)} />
      </Section>
    </>
  )
}

const CUSTOM_FONT = '\u0000custom'

/** Terminal font: installed fonts to select from, monospace first, or any font name entered by hand. */
function FontRow() {
  const value = useSettings((s) => s.settings.fontFamily)
  const set = useSet()
  const [installed, setInstalled] = useState<InstalledFont[] | null>(null)
  const [custom, setCustom] = useState(false)
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    let active = true
    installedFonts()
      .catch((err: unknown) => {
        // The list only adds choices: without it the font can still be entered by name
        console.error('Installed fonts could not be listed', err)
        return []
      })
      .then((fonts) => active && setInstalled(fonts))
    return () => {
      active = false
    }
  }, [])
  useEffect(() => setDraft(value), [value])

  const choices = fontChoices(installed ?? [], value)
  const showCustom = custom || (installed !== null && choices.current === null)
  const missing = installed !== null && installed.length > 0 && choices.current === null
  const saveDraft = (): void => set('fontFamily', cleanFontFamily(draft))
  const group = (label: string, fonts: string[]): ReactNode =>
    fonts.length > 0 && (
      <optgroup label={label}>
        {fonts.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </optgroup>
    )

  return (
    <Item id="fontFamily">
      <Row
        id="fontFamily"
        hint={
          missing
            ? t('This font is not installed on this computer. The terminal uses {font} instead.', { font: BUNDLED_FONT })
            : choices.current && choices.other.includes(choices.current)
              ? t('Fonts with characters of different widths can misalign columns in the terminal.')
              : undefined
        }
      >
        <Select
          className="w-64"
          data-testid="font-family"
          disabled={installed === null}
          value={showCustom ? CUSTOM_FONT : (choices.current ?? '')}
          onChange={(e) => {
            if (e.target.value === CUSTOM_FONT) {
              setCustom(true)
              return
            }
            setCustom(false)
            set('fontFamily', e.target.value)
          }}
        >
          {group(t('Included with LinTerm'), choices.bundled)}
          {group(t('Monospace fonts'), choices.mono)}
          {group(t('Other fonts'), choices.other)}
          <option value={CUSTOM_FONT}>{t('Custom font')}</option>
        </Select>
      </Row>
      {showCustom && (
        <Row id="fontFamily" label={t('Font name')} hint={t('Enter the name of an installed font.')}>
          <Input
            className="w-64"
            data-testid="font-family-custom"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={saveDraft}
            onKeyDown={(e) => e.key === 'Enter' && saveDraft()}
          />
        </Row>
      )}
      <div
        className="my-1 truncate rounded-md border border-line px-2.5 py-1.5 text-fg-2"
        style={{ fontFamily: terminalFontStack(value), fontSize: 13 }}
        data-testid="font-preview"
        aria-hidden
      >
        user@host:~$ ls -la  0O 1lI {'{}'} [] =&gt; ~
      </div>
    </Item>
  )
}

function SerialPortsSection() {
  const checked = useSettings((s) => s.settings.showSerialPorts)
  const set = useSet()
  return (
    <Section id="serialPorts">
      <SettingSwitch id="showSerialPorts" checked={checked} onChange={(v) => set('showSerialPorts', v)} />
    </Section>
  )
}

function LocalShellSection() {
  const value = useSettings((s) => s.settings.localShell)
  const { shells, loaded } = useLocalShells()
  const set = useSet()
  useEffect(() => {
    // Picks up shells or WSL distributions installed while the app is running
    void useLocalShells.getState().refresh()
  }, [])
  const missing = loaded && value !== '' && !shells.some((s) => s.id === value)

  return (
    <Section id="localShell">
      <Row
        id="localShell"
        hint={
          missing
            ? t('The selected shell is not available on this computer. Select another shell.')
            : t('Used for new local terminals. Other shells can be opened from the new tab menu.')
        }
      >
        <Select value={value} onChange={(e) => set('localShell', e.target.value)} className="w-64" data-testid="local-shell">
          <option value="">{t('System default')}</option>
          {shells.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
          {missing && <option value={value}>{t('{name} (not available)', { name: value })}</option>}
        </Select>
      </Row>
    </Section>
  )
}

/* ------------------------------------------------------------------ */

/** Offers to let sessions of a protocol that set one of the usernames explicitly use the default credentials. */
async function offerDefaultSwitch(protocol: LoginProtocol, usernames: string[]): Promise<void> {
  const candidates = [...new Set(usernames.map((u) => u.trim()).filter(Boolean))]
  if (candidates.length === 0) return
  const affected = allSessions(useSessions.getState().tree).filter(
    (s) => loginProtocol(s.config.protocol) === protocol && !s.config.credential && candidates.includes(s.config.username.trim())
  )
  if (affected.length === 0) return
  const names = [...new Set(affected.map((s) => `“${s.config.username.trim()}”`))].join(t(' or '))
  const ok = await confirmDialog({
    title:
      affected.length === 1
        ? t('1 session has {names} set explicitly', { names })
        : t('{count} sessions have {names} set explicitly', { count: affected.length, names }),
    message: t('Switch them to the default credentials? Future changes to the default will then apply to them automatically.'),
    confirmLabel: t('Use default'),
    cancelLabel: t('Keep as is')
  })
  if (ok) {
    const n = useSessions.getState().useDefaultUsernameFor(candidates, protocol)
    toast.success(n === 1 ? t('1 session now uses the default credentials') : t('{count} sessions now use the default credentials', { count: n }))
  }
}

/** Default credential profile of one protocol */
function DefaultCredentialRow({ protocol }: { protocol: LoginProtocol }) {
  const key = protocol === 'rdp' ? 'rdpCredential' : 'sshCredential'
  const value = useSettings((s) => s.settings[key])
  const profiles = useSettings((s) => s.settings.credentials)
  const set = useSet()
  const current = profiles.some((p) => p.id === value) ? value : ''

  return (
    <Row
      id={key}
      hint={
        protocol === 'rdp'
          ? t('Used by all RDP sessions without a specific username. If none is selected, the username is requested when connecting.')
          : t('Used by all SSH sessions without a specific username. If none is selected, the username is requested when connecting.')
      }
    >
      <div className="flex items-center gap-2">
        <Select
          className="w-56"
          value={current}
          data-testid={protocol === 'rdp' ? 'rdp-default-credential' : 'ssh-default-credential'}
          onChange={(e) => {
            const id = e.target.value
            set(key, id)
            const profile = profiles.find((p) => p.id === id)
            const previous = profiles.find((p) => p.id === current)
            if (profile) void offerDefaultSwitch(protocol, [profile.username, previous?.username ?? ''])
          }}
        >
          <option value="">{t('None')}</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {credentialLabel(p)}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="ghost" onClick={() => useDialogs.getState().setSettingsOpen(true, 'credentials')}>
          {t('Manage …')}
        </Button>
      </div>
    </Row>
  )
}

function CredentialsPage() {
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const [editing, setEditing] = useState<CredentialProfile | 'new' | null>(null)
  const [withPassword, setWithPassword] = useState<Set<string>>(new Set())

  const refreshPasswords = useCallback(async () => {
    const ids = useSettings.getState().settings.credentials.map((c) => c.id)
    const has = await Promise.all(ids.map(async (id) => [id, (await api.secrets.has(credentialSecretId(id))).password] as const))
    setWithPassword(new Set(has.filter(([, h]) => h).map(([id]) => id)))
  }, [])
  useEffect(() => {
    void refreshPasswords()
  }, [refreshPasswords, settings.credentials])

  const defaultsOf = (id: string): LoginProtocol[] => [
    ...(settings.sshCredential === id ? (['ssh'] as const) : []),
    ...(settings.rdpCredential === id ? (['rdp'] as const) : [])
  ]

  const remove = async (profile: CredentialProfile): Promise<void> => {
    const users = allSessions(useSessions.getState().tree).filter((s) => s.config.credential === profile.id).length
    const ok = await confirmDialog({
      title: t('Delete credentials “{name}”?', { name: credentialLabel(profile) }),
      message:
        (users === 1
          ? t('1 session uses these credentials and will use the default credentials instead.')
          : users > 1
            ? t('{count} sessions use these credentials and will use the default credentials instead.', { count: users })
            : '') + (users > 0 ? ' ' : '') + t('The saved password is deleted.'),
      confirmLabel: t('Delete'),
      danger: true
    })
    if (!ok) return
    const { settings: current } = useSettings.getState()
    // The main process deletes the saved password when it receives the settings without the profile
    update({
      credentials: current.credentials.filter((c) => c.id !== profile.id),
      sshCredential: current.sshCredential === profile.id ? '' : current.sshCredential,
      rdpCredential: current.rdpCredential === profile.id ? '' : current.rdpCredential
    })
  }

  const saved = (profile: CredentialProfile, previous: CredentialProfile | null): void => {
    void refreshPasswords()
    if (!previous || previous.username === profile.username) return
    const s = useSettings.getState().settings
    void (async () => {
      for (const protocol of ['ssh', 'rdp'] as const) {
        if ((protocol === 'rdp' ? s.rdpCredential : s.sshCredential) === profile.id) await offerDefaultSwitch(protocol, [previous.username, profile.username])
      }
    })()
  }

  return (
    <>
      <Section
        id="credentialProfiles"
        description={t(
          'Credentials that several sessions use, for example a domain account. Passwords are saved encrypted with the master password and are never part of exported or shared session files.'
        )}
      >
        <Item id="credentials">
          {settings.credentials.length === 0 && <p className="py-2 text-[13px] text-fg-3">{t('No credentials have been added.')}</p>}
          {settings.credentials.map((profile) => {
            const defaults = defaultsOf(profile.id)
            return (
              <div key={profile.id} className="flex items-center gap-2.5 border-b border-line py-2 last:border-b-0" data-testid="credential-profile">
                <UserRoundKey size={15} className="shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px]">{credentialLabel(profile)}</div>
                  <div className="truncate text-xs text-fg-3">
                    {[
                      profile.domain ? `${profile.domain}\\${profile.username}` : profile.username,
                      withPassword.has(profile.id) ? t('Password saved') : t('No password saved'),
                      defaults.length > 0 ? t('Default for {protocols}', { protocols: defaults.map((p) => p.toUpperCase()).join(t(' and ')) }) : ''
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setEditing(profile)} data-testid="credential-edit">
                  {t('Edit …')}
                </Button>
                <button
                  type="button"
                  aria-label={t('Delete')}
                  onClick={() => void remove(profile)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-danger"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )
          })}
          <div className="flex flex-wrap items-center gap-2 py-2">
            <Button size="sm" disabled={settings.credentials.length >= CREDENTIAL_PROFILES_MAX} onClick={() => setEditing('new')} data-testid="credential-add">
              <Plus size={12} /> {t('Add credentials …')}
            </Button>
          </div>
        </Item>
      </Section>
      {editing && <CredentialProfileDialog profile={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={saved} />}
    </>
  )
}

function SshPage() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [socketDraft, setSocketDraft] = useState(settings.agentSocket)
  const [status, setStatus] = useState<AgentStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [localKeys, setLocalKeys] = useState<string[]>([])
  const [generating, setGenerating] = useState(false)
  const [publicKey, setPublicKey] = useState<{ info: PublicKeyInfo; path: string } | null>(null)

  const showPublicKey = async (path: string): Promise<void> => {
    const info = await loadPublicKey(path)
    if (info) setPublicKey({ info, path })
  }

  const refresh = useCallback(async () => {
    setChecking(true)
    setStatus(await api.agent.status())
    setChecking(false)
  }, [])

  useEffect(() => {
    void refresh()
    void api.agent.findLocalKeys().then(setLocalKeys)
  }, [refresh, settings.agentSocket, settings.agentUseSystem])

  const addKey = async (path: string): Promise<void> => {
    const current = useSettings.getState().settings.agentKeys
    if (current.some((k) => k.path === path)) {
      toast.info(t('This key has already been added'))
      return
    }
    const info = await api.agent.inspectKey(path)
    if (!info.ok) {
      toast.error(t('The key cannot be used'), info.error)
      return
    }
    const key: AgentKey = { id: newId(), path, label: info.value.comment || path.split(/[\\/]/).pop() || path, fingerprint: info.value.fingerprint }
    if (info.value.encrypted) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const pass = await textDialog({
          title: t('Passphrase for the key'),
          message: attempt > 0 ? t('Incorrect passphrase. Please try again.') : `${path}\n${t('The passphrase is saved encrypted with the master password and does not need to be entered on every connection.')}`,
          label: t('Passphrase'),
          password: true,
          confirmLabel: t('Save'),
          cancelLabel: t('Ask when connecting')
        })
        if (pass === null) break
        const r = await api.agent.savePassphrase(key.id, path, pass)
        if (r.ok) break
        if (r.error !== t('Incorrect passphrase.')) {
          toast.error(t('Passphrase could not be saved'), r.error)
          break
        }
      }
    }
    set('agentKeys', [...useSettings.getState().settings.agentKeys, key])
    toast.success(t('Key “{name}” added', { name: key.label }))
  }

  const removeKey = async (key: AgentKey): Promise<void> => {
    const ok = await confirmDialog({
      title: t('Remove “{name}”?', { name: key.label }),
      message: t('The key file is not deleted. LinTerm will no longer use this key.'),
      confirmLabel: t('Remove'),
      danger: true
    })
    if (!ok) return
    set('agentKeys', useSettings.getState().settings.agentKeys.filter((k) => k.id !== key.id))
    await api.secrets.remove(agentKeySecretId(key.id))
  }

  const suggestions = localKeys.filter((p) => !settings.agentKeys.some((k) => k.path === p))
  const sourceLabel = status?.source === 'custom' ? t('custom path') : status?.source === 'env' ? t('from SSH_AUTH_SOCK') : t('detected automatically')

  return (
    <>
      <Section id="sshUsername">
        <DefaultCredentialRow protocol="ssh" />
      </Section>

      <Section
        id="agent"
        description={t('Sessions that use “SSH agent” authentication first try the system agent and then the keys added to LinTerm below.')}
      >
        <SettingSwitch
          id="agentUseSystem"
          checked={settings.agentUseSystem}
          onChange={(v) => set('agentUseSystem', v)}
        />
        {settings.agentUseSystem && (
          <>
            <Item id="agentUseSystem">
              <div className="flex items-start gap-2.5 border-t border-line py-2.5" data-testid="agent-status">
                {checking || !status ? (
                  <RefreshCw size={16} className="mt-0.5 shrink-0 animate-spin text-fg-3" />
                ) : status.socket && !status.error ? (
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" />
                ) : (
                  <XCircle size={16} className="mt-0.5 shrink-0 text-danger" />
                )}
                <div className="min-w-0 flex-1 text-[13px]">
                  {!status ? (
                    t('Searching for agent …')
                  ) : !status.socket ? (
                    t('No agent was found. Add keys to LinTerm below or specify a socket path.')
                  ) : status.error ? (
                    <>
                      {status.error}
                      <div className="truncate font-mono text-xs text-fg-3">{status.socket}</div>
                    </>
                  ) : (
                    <>
                      {t('Agent found ({source})', { source: sourceLabel })} ·{' '}
                      {status.identities.length === 0
                        ? t('contains no keys')
                        : status.identities.length === 1
                          ? t('1 key')
                          : t('{count} keys', { count: status.identities.length })}
                      <div className="truncate font-mono text-xs text-fg-3" title={status.socket}>
                        {status.socket}
                      </div>
                      {status.identities.map((id) => (
                        <div key={id.fingerprint} className="mt-1 flex items-center gap-1.5 text-xs text-fg-2">
                          <KeyRound size={12} className="shrink-0 text-fg-3" />
                          <span className="truncate">{id.comment || id.type}</span>
                          <span className="truncate font-mono text-fg-3">{id.fingerprint.slice(0, 22)}…</span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
                <Button size="sm" variant="ghost" onClick={() => void refresh()} aria-label={t('Check again')}>
                  <RefreshCw size={12} />
                </Button>
              </div>
            </Item>
            <Advanced section="agent">
              <Row id="agentSocket">
                <Input
                  className="w-56 font-mono text-xs"
                  value={socketDraft}
                  placeholder={status?.source !== 'custom' && status?.socket ? status.socket : '/run/user/…/ssh'}
                  onChange={(e) => setSocketDraft(e.target.value)}
                  onBlur={() => set('agentSocket', socketDraft.trim())}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    set('agentSocket', socketDraft.trim())
                  }}
                />
              </Row>
            </Advanced>
          </>
        )}
      </Section>

      <Section id="keys" description={t('Available without a system agent. Passphrases are saved encrypted with the master password.')}>
        <Item id="agentKeys">
          {settings.agentKeys.length === 0 && <p className="py-2 text-[13px] text-fg-3">{t('No keys have been added.')}</p>}
          {settings.agentKeys.map((key) => (
            <div key={key.id} className="flex items-center gap-2.5 border-b border-line py-2 last:border-b-0" data-testid="agent-key">
              <Lock size={15} className="shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px]">{key.label}</div>
                <div className="truncate font-mono text-xs text-fg-3" title={key.path}>
                  {key.path}
                </div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => void showPublicKey(key.path)} data-testid="agent-key-public">
                {t('Public key …')}
              </Button>
              <button
                type="button"
                aria-label={t('Remove')}
                onClick={() => void removeKey(key)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-danger"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 py-2">
            <Button
              size="sm"
              onClick={async () => {
                const p = await api.dialog.pickKeyFile()
                if (p) await addKey(p)
              }}
            >
              <Plus size={12} /> {t('Add key file …')}
            </Button>
            <Button size="sm" onClick={() => setGenerating(true)} data-testid="keygen-open">
              <KeyRound size={12} /> {t('Generate key …')}
            </Button>
          </div>
          {suggestions.length > 0 && (
            <div className="border-t border-line py-2">
              <div className="mb-1 text-xs text-fg-3">{t('Found in ~/.ssh:')}</div>
              {suggestions.map((p) => (
                <div key={p} className="flex items-center gap-2 py-0.5">
                  <KeyRound size={13} className="shrink-0 text-fg-3" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{p}</span>
                  <button type="button" className={cn('shrink-0 text-xs font-medium text-accent hover:underline')} onClick={() => void showPublicKey(p)}>
                    {t('Public key …')}
                  </button>
                  <button type="button" className={cn('shrink-0 text-xs font-medium text-accent hover:underline')} onClick={() => void addKey(p)}>
                    {t('Add')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </Item>
      </Section>

      <Section id="fallback">
        <SettingSwitch
          id="agentTryDefaultKeys"
          checked={settings.agentTryDefaultKeys}
          onChange={(v) => set('agentTryDefaultKeys', v)}
        />
      </Section>
      {generating && <GenerateKeyDialog onClose={() => setGenerating(false)} />}
      {publicKey && <PublicKeyDialog {...publicKey} onClose={() => setPublicKey(null)} />}
    </>
  )
}

/* ------------------------------------------------------------------ */

function RdpPage() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  return (
    <>
      <Section id="rdpUsername">
        <DefaultCredentialRow protocol="rdp" />
      </Section>

      <Section
        id="rdpToken"
        description={t(
          'Some two-factor solutions for Windows expect the one-time token as part of the username or password. LinTerm can ask for the token on every connection and add it. The token is not saved.'
        )}
      >
        <SettingSwitch id="rdpToken" checked={settings.rdpToken} onChange={(v) => set('rdpToken', v)} />
        {settings.rdpToken && (
          <Item id="rdpToken">
            <div className="border-t border-line py-2">
              <div className="text-[13px]">{t('Token format')}</div>
              <div className="mb-2 text-xs text-fg-3">{t('Used by all sessions that ask for a token, unless a session sets its own format.')}</div>
              <RdpTokenFormatEditor
                value={settings.rdpTokenFormat}
                onChange={(v) => set('rdpTokenFormat', v)}
                exampleUser={defaultUsernameFor(settings, 'rdp')}
                testId="rdp-token-format"
              />
            </div>
          </Item>
        )}
      </Section>

      <Section id="rdpKeyboard">
        <SettingSwitch id="rdpCaptureSystemKeys" checked={settings.rdpCaptureSystemKeys} onChange={(v) => set('rdpCaptureSystemKeys', v)} />
      </Section>
    </>
  )
}

/* ------------------------------------------------------------------ */

/** Session logs (terminal output written to files) and the application log. */
function LoggingPage() {
  return (
    <>
      <SessionLogsSection />
      <AppLogsSection />
    </>
  )
}

/** Application log: what LinTerm does, for troubleshooting, with a redacted export */
function AppLogsSection() {
  const level = useSettings((s) => s.settings.appLogLevel)
  const set = useSet()
  const [dir, setDir] = useState('')
  const [exporting, setExporting] = useState(false)
  useEffect(() => {
    void api.appLog.dir().then(setDir)
  }, [])
  const openDir = async (): Promise<void> => {
    const r = await api.appLog.openDir()
    if (!r.ok) toast.error(t('The log folder could not be opened.'), r.error)
  }
  const exportLogs = async (): Promise<void> => {
    setExporting(true)
    try {
      const r = await api.appLog.exportRedacted()
      if (!r) return
      if (r.ok) toast.info(t('Redacted logs exported.'), r.value.path, { label: t('Show in folder'), run: () => void api.appLog.showExported() })
      else toast.error(t('The logs could not be exported.'), r.error)
    } finally {
      setExporting(false)
    }
  }
  return (
    <Section
      id="appLogs"
      description={t(
        'Application logs record what LinTerm does, such as connections, failed requests and errors, to help with troubleshooting. They are stored only on this computer and never contain passwords, passphrases or terminal output.'
      )}
    >
      <Row
        id="appLogLevel"
        hint={level === 'debug' ? t('Debug also records every request within the app. Use it only while you investigate a problem.') : undefined}
      >
        <Select
          className="w-48"
          data-testid="app-log-level"
          value={level}
          onChange={(e) => set('appLogLevel', e.target.value as LogLevelSetting)}
        >
          <option value="off">{t('Off')}</option>
          <option value="error">{t('Errors')}</option>
          <option value="warn">{t('Warnings and errors')}</option>
          <option value="info">{t('Information')}</option>
          <option value="debug">{t('Debug')}</option>
        </Select>
      </Row>
      <Row id="appLogDir" hint={dir}>
        <IconButton label={t('Open folder')} onClick={() => void openDir()} data-testid="app-log-open-dir">
          <FolderOpen size={15} />
        </IconButton>
      </Row>
      <Row id="appLogExport">
        <Button size="sm" disabled={exporting} onClick={() => void exportLogs()} data-testid="app-log-export">
          {t('Export …')}
        </Button>
      </Row>
    </Section>
  )
}

/** Session logs: terminal output written to files. */
function SessionLogsSection() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [defaultDir, setDefaultDir] = useState('')
  const [draft, setDraft] = useState(settings.sessionLogFileName)
  useEffect(() => {
    void api.sessionLog.defaultDir().then(setDefaultDir)
  }, [])
  const draftValid = isValidLogFileName(draft.trim())
  const saveDraft = (): void => {
    if (draftValid) set('sessionLogFileName', draft.trim())
  }
  const pickDir = async (): Promise<void> => {
    const dir = await api.sessionLog.pickDir()
    if (dir) set('sessionLogDir', dir)
  }
  const openDir = async (): Promise<void> => {
    const r = await api.sessionLog.openDir()
    if (!r.ok) toast.error(t('The log folder could not be opened.'), r.error)
  }
  const text = settings.sessionLogFormat === 'text'

  return (
    <Section
      id="sessionLogs"
      description={t(
        'Logs contain all terminal output, which may include confidential data such as file contents. Keyboard input is not logged, so passwords entered at prompts that do not display the input are not included.'
      )}
    >
      <SettingSwitch
        id="sessionLog"
        checked={settings.sessionLog}
        onChange={(v) => set('sessionLog', v)}
      />
      <SettingSwitch id="sessionLogLocal" checked={settings.sessionLogLocal} onChange={(v) => set('sessionLogLocal', v)} />
      <Row id="sessionLogDir" hint={settings.sessionLogDir || defaultDir}>
        <div className="flex gap-1">
          <Button size="sm" onClick={() => void pickDir()} data-testid="session-log-pick-dir">
            {t('Select …')}
          </Button>
          {settings.sessionLogDir && (
            <Button size="sm" onClick={() => set('sessionLogDir', '')}>
              {t('Default')}
            </Button>
          )}
          <IconButton label={t('Open folder')} onClick={() => void openDir()}>
            <FolderOpen size={15} />
          </IconButton>
        </div>
      </Row>
      <Row
        id="sessionLogFormat"
        hint={
          text
            ? t('Colors and control characters are removed. Output of full-screen programs such as vim or less is not included.')
            : t('The output as received, including escape sequences. It can be replayed in a terminal, for example with cat.')
        }
      >
        <Select
          className="w-40"
          data-testid="session-log-format"
          value={settings.sessionLogFormat}
          onChange={(e) => set('sessionLogFormat', e.target.value as SessionLogFormat)}
        >
          <option value="text">{t('Plain text')}</option>
          <option value="raw">{t('Raw output')}</option>
        </Select>
      </Row>
      {text && (
        <SettingSwitch
          id="sessionLogTimestamps"
          checked={settings.sessionLogTimestamps}
          onChange={(v) => set('sessionLogTimestamps', v)}
        />
      )}
      <Advanced section="sessionLogs">
        <Row
          id="sessionLogFileName"
          hint={
            draft.trim() && !draftValid
              ? t('Enter a relative file name on a single line, for example {example}.', { example: DEFAULT_LOG_FILE_NAME })
              : t('Placeholders: {list}. Use / to create subfolders.', { list: '{session} {host} {port} {user} {date} {time}' })
          }
        >
          <Input
            className="w-56"
            data-testid="session-log-file-name"
            value={draft}
            maxLength={LOG_FILE_NAME_MAX}
            placeholder={DEFAULT_LOG_FILE_NAME}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={saveDraft}
            onKeyDown={(e) => e.key === 'Enter' && saveDraft()}
          />
        </Row>
        <Row id="sessionLogMaxSizeMb">
          <Select
            className="w-40"
            value={String(settings.sessionLogMaxSizeMb)}
            onChange={(e) => set('sessionLogMaxSizeMb', Number(e.target.value))}
          >
            {(LOG_SIZE_LIMITS as readonly number[]).includes(settings.sessionLogMaxSizeMb) ? null : (
              <option value={String(settings.sessionLogMaxSizeMb)}>{formatNumber(settings.sessionLogMaxSizeMb)} MB</option>
            )}
            {LOG_SIZE_LIMITS.map((mb) => (
              <option key={mb} value={String(mb)}>
                {mb === 0 ? t('No limit') : mb >= 1000 ? `${formatNumber(mb / 1000)} GB` : `${formatNumber(mb)} MB`}
              </option>
            ))}
          </Select>
        </Row>
      </Advanced>
    </Section>
  )
}

/* ------------------------------------------------------------------ */

/** Shared session files on a network drive */
/** Opens the actions manager; the settings dialog closes first because it would stay on top */
function openActionsManager(selectId?: string): void {
  useDialogs.getState().setSettingsOpen(false)
  useDialogs.getState().openActionsManager(selectId)
}

function ActionsPage() {
  const actions = useActions((s) => s.actions)
  return (
    <>
      <Section
        id="actionsLibrary"
        description={t('Scripts that LinTerm transfers to a host over the existing SSH connection and runs there, on one host or on all hosts of a folder.')}
      >
        <Item id="actions">
          {actions.length === 0 && <p className="py-2 text-[13px] text-fg-3">{t('No actions have been created.')}</p>}
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => openActionsManager(a.id)}
              data-testid="settings-action"
              className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left hover:bg-hover"
            >
              <Zap size={14} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{a.name || t('Untitled')}</span>
                {a.description && <span className="block truncate text-xs text-fg-3">{a.description}</span>}
              </span>
              {a.sudo && (
                <span className="flex shrink-0 items-center gap-1 text-xs text-fg-3">
                  <ShieldCheck size={12} /> {t('with sudo')}
                </span>
              )}
              <ChevronRight size={14} className="shrink-0 text-fg-3" />
            </button>
          ))}
          <div className="py-2">
            <Button size="sm" onClick={() => openActionsManager()} data-testid="settings-manage-actions">
              <Settings2 size={12} /> {t('Manage actions …')}
            </Button>
          </div>
        </Item>
      </Section>
      <Section id="actionsRun">
        <Item id="actionsRun">
          <ul className="list-disc py-1.5 pl-4 text-[13px] text-fg-2" data-testid="settings-actions-run">
            <li>{t('Right-click a session or folder in the sidebar and select “Run action”. For a folder, the action runs on all SSH sessions in it.')}</li>
            <li>{t('Select “Actions” in the toolbar to run an action on the session of the active tab.')}</li>
            <li>{t('With an SSH tab active, search for the action in the command palette ({shortcut}).', { shortcut: shortcutLabel('K') })}</li>
          </ul>
        </Item>
      </Section>
    </>
  )
}

function SharingPage() {
  const sources = useSettings((s) => s.settings.sharedSources)
  const views = useShared((s) => s.views)
  const set = useSet()
  const managed = useManaged('sharedSources')

  const add = (path: string): void => {
    if (sources.some((x) => x.path === path)) {
      toast.info(t('This file has already been added.'))
      return
    }
    set('sharedSources', [...sources, { id: globalThis.crypto.randomUUID(), path, name: '' }])
  }

  const remove = async (id: string): Promise<void> => {
    const ok = await confirmDialog({
      title: t('Remove shared session file?'),
      message: t('The sessions of this file are no longer shown. The file itself is not changed. Passwords saved for its sessions are deleted.'),
      confirmLabel: t('Remove'),
      danger: true
    })
    if (!ok) return
    set(
      'sharedSources',
      sources.filter((x) => x.id !== id)
    )
    await api.secrets.removeByPrefix(sharedIdPrefix(id))
  }

  const setTrusted = async (id: string, trusted: boolean): Promise<void> => {
    if (trusted) {
      const ok = await confirmDialog({
        title: t('Trust this shared session file?'),
        message: t(
          'Everyone who can change the file can then use your login: its sessions use the saved password of your default credentials, run their start commands without asking and may use key files on other computers. Trust a file only if only trusted people can change it.'
        ),
        confirmLabel: t('Trust file'),
        danger: true
      })
      if (!ok) return
    }
    // Read the list again: it may have changed while the dialog was open
    const current = useSettings.getState().settings.sharedSources
    set(
      'sharedSources',
      current.map((x) => (x.id === id ? { ...x, trusted } : x))
    )
  }

  const statusText = (id: string): string => {
    const view = views.find((v) => v.id === id)
    if (!view) return ''
    if (view.status === 'offline') return t('Not reachable. The last copy that could be read is shown.')
    if (view.status === 'invalid') return t('The file is not a valid LinTerm session file.')
    return view.writable ? t('Editable') : t('Read only. You do not have permission to change the file.')
  }

  return (
    <Section
      id="sharedSources"
      description={t(
        'Session files on a network drive that several people use, shown below your own sessions. They contain no passwords. Editing is offered only if you have write permission on the file.'
      )}
    >
      <Item id="sharedSources">
        {managed && <ManagedHint />}
        <fieldset disabled={managed} className="min-w-0">
        {sources.length === 0 && <p className="py-2 text-[13px] text-fg-3">{t('No shared session files have been added.')}</p>}
        {sources.map((source) => {
          const view = views.find((v) => v.id === source.id)
          return (
            <div key={source.id} className="flex items-center gap-2.5 border-b border-line py-2 last:border-b-0" data-testid="shared-source">
              <Users size={15} className="shrink-0 text-accent" />
              <div className="min-w-0 flex-1">
                <Input
                  className="h-7 max-w-64"
                  value={source.name}
                  placeholder={view?.name ?? ''}
                  aria-label={t('Name')}
                  onChange={(e) => set('sharedSources', sources.map((x) => (x.id === source.id ? { ...x, name: e.target.value } : x)))}
                />
                <div className="mt-1 truncate font-mono text-xs text-fg-3" title={source.path}>
                  {source.path}
                </div>
                <div className={cn('text-xs', view && view.status !== 'ok' ? 'text-warning' : 'text-fg-3')} data-testid="shared-source-status">
                  {statusText(source.id)}
                </div>
                <div data-testid="shared-source-trust">
                  <Switch
                    label={t('Trust this file')}
                    description={
                      source.trusted
                        ? t('Sessions of this file use the saved password of your default credentials and run their start commands without asking.')
                        : t('Sessions of this file ask for the password and confirm start commands before they run, because other people can change the file.')
                    }
                    checked={source.trusted === true}
                    onChange={(v) => void setTrusted(source.id, v)}
                  />
                </div>
              </div>
              <button
                type="button"
                aria-label={t('Remove')}
                onClick={() => void remove(source.id)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-danger"
              >
                <Trash2 size={14} />
              </button>
            </div>
          )
        })}
        <div className="flex flex-wrap items-center gap-2 py-2">
          <Button
            size="sm"
            disabled={sources.length >= SHARED_SOURCES_MAX}
            data-testid="shared-add"
            onClick={async () => {
              const p = await api.shared.pickFile()
              if (p) add(p)
            }}
          >
            <Plus size={12} /> {t('Add file …')}
          </Button>
          <Button
            size="sm"
            disabled={sources.length >= SHARED_SOURCES_MAX}
            data-testid="shared-create"
            onClick={async () => {
              const r = await api.shared.createFile()
              if (!r) return
              if (r.ok) add(r.value)
              else toast.error(t('The file could not be created'), r.error)
            }}
          >
            <FilePlus size={12} /> {t('Create new file …')}
          </Button>
        </div>
        </fieldset>
      </Item>
    </Section>
  )
}
