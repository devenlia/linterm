import { CheckCircle2, FilePlus, FolderOpen, Users, Info, KeyRound, Lock, Minus, Plus, RefreshCw, ShieldAlert, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { newId } from '@shared/tree'
import { agentKeySecretId, TERMINAL_THEMES, type AgentKey, type AgentStatus, type Protocol, type Settings, type TerminalThemeName } from '@shared/types'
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
import { DEFAULT_LOG_FILE_NAME, isValidLogFileName, LOG_FILE_NAME_MAX, LOG_SIZE_LIMITS, type SessionLogFormat } from '@shared/sessionLog'
import { installedFonts } from '@/lib/localFonts'
import { TERMINAL_THEME_LABEL } from '@/lib/terminalThemes'
import { api, cn, isMac } from '@/lib/util'
import { confirmDialog, textDialog, useDialogs, type SettingsTab } from '@/stores/dialogs'
import { useLocalShells } from '@/stores/localShells'
import { useSessions } from '@/stores/sessions'
import { useShared } from '@/stores/shared'
import { SHARED_SOURCES_MAX, sharedIdPrefix } from '@shared/sharedSessions'
import { useSettings } from '@/stores/settings'
import { useVault } from '@/stores/vault'
import { toast } from '@/stores/toasts'
import { checkForUpdates } from '@/lib/updates'
import { RdpTokenFormatEditor } from './RdpTokenFormatEditor'
import { Button, IconButton, Input, Modal, Segmented, Select, Switch } from '../ui'
import { formatNumber, t, type LanguagePref } from '@shared/i18n'

function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 border-l-2 border-accent pl-1.5 text-xs font-semibold text-fg-2">{title}</h3>
      {description && <p className="mb-1.5 text-xs text-fg-3">{description}</p>}
      <div className="rounded-lg bg-window px-3 py-1.5">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <span className="flex flex-col">
        <span className="text-[13px]">{label}</span>
        {hint && <span className="text-xs text-fg-3">{hint}</span>}
      </span>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  )
}

export function SettingsDialog() {
  const open = useDialogs((s) => s.settingsOpen)
  const tab = useDialogs((s) => s.settingsTab)
  const setOpen = useDialogs((s) => s.setSettingsOpen)
  const [version, setVersion] = useState('')

  useEffect(() => {
    if (open) void api.app.version().then(setVersion)
  }, [open])

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title={t('Settings')}
      width={580}
      noInitialFocus
      footer={
        <>
          <span className="mr-auto text-xs text-fg-3">
            LinTerm {version} ·{' '}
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
      <Segmented<SettingsTab>
        className="mb-4 flex w-full"
        value={tab}
        onChange={(v) => useDialogs.setState({ settingsTab: v })}
        options={[
          { value: 'general', label: t('General') },
          { value: 'terminal', label: 'Terminal' },
          { value: 'ssh', label: t('SSH & Keys') },
          { value: 'rdp', label: 'RDP' }
        ]}
      />
      {tab === 'general' && <GeneralTab />}
      {tab === 'terminal' && <TerminalTab />}
      {tab === 'ssh' && <SshTab />}
      {tab === 'rdp' && <RdpTab />}
    </Modal>
  )
}

function useSet(): <K extends keyof Settings>(key: K, value: Settings[K]) => void {
  const update = useSettings((s) => s.update)
  return (key, value) => update({ [key]: value } as Partial<Settings>)
}

/* ------------------------------------------------------------------ */

function GeneralTab() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [checkingUpdate, setCheckingUpdate] = useState(false)

  return (
    <>
      <Section title={t('Appearance')}>
        <Row label={t('Language')}>
          <Select value={settings.language} onChange={(e) => set('language', e.target.value as LanguagePref)} className="w-44" data-testid="language">
            <option value="system">{t('System language')}</option>
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </Select>
        </Row>
        <Row label={t('Theme')}>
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
        <Row label={t('Interface size')}>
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
        <Row label={t('File browser')} hint={t('In the sidebar, the file browser replaces the session list. Switch between them at the top of the sidebar.')}>
          <Segmented
            value={settings.sftpPosition}
            onChange={(v) => set('sftpPosition', v)}
            options={[
              { value: 'right', label: <span data-testid="sftp-position-right">{t('Right')}</span> },
              { value: 'sidebar', label: <span data-testid="sftp-position-sidebar">{t('Sidebar')}</span> }
            ]}
          />
        </Row>
      </Section>
      <FileBrowserSection />
      <Section title={t('Behavior')}>
        <Switch
          label={t('Show server load in the status bar')}
          description={t('CPU, memory, disk, load and network usage of the active server (Linux only)')}
          checked={settings.showHostStats}
          onChange={(v) => set('showHostStats', v)}
        />
        <Switch
          label={t('Confirm before closing tabs')}
          description={t('Only when a shell is still running in the tab')}
          checked={settings.confirmCloseConnected}
          onChange={(v) => set('confirmCloseConnected', v)}
        />
        <Switch
          label={t('Confirm before quitting')}
          description={t('Only when shells are still running')}
          checked={settings.confirmQuit}
          onChange={(v) => set('confirmQuit', v)}
        />
        <Switch
          label={t('Warn before sudo mode')}
          description={t('Show a risk notice before the file browser uses administrator rights')}
          checked={settings.sudoWarning}
          onChange={(v) => set('sudoWarning', v)}
        />
      </Section>
      <SharedSessionsSection />
      <Section title={t('Updates')}>
        <Switch
          label={t('Check for updates automatically')}
          description={t('Checks GitHub at startup and once a day. Updates are not downloaded or installed automatically.')}
          checked={settings.updateCheck === 'on'}
          onChange={(v) => set('updateCheck', v ? 'on' : 'off')}
        />
        <Row label={t('Check for updates now')}>
          <Button
            size="sm"
            disabled={checkingUpdate}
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
      <PasswordsSection />
    </>
  )
}

/* ------------------------------------------------------------------ */

/** Shared session files on a network drive */
function SharedSessionsSection() {
  const sources = useSettings((s) => s.settings.sharedSources)
  const views = useShared((s) => s.views)
  const set = useSet()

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

  const statusText = (id: string): string => {
    const view = views.find((v) => v.id === id)
    if (!view) return ''
    if (view.status === 'offline') return t('Not reachable. The last copy that could be read is shown.')
    if (view.status === 'invalid') return t('The file is not a valid LinTerm session file.')
    return view.writable ? t('Editable') : t('Read only. You do not have permission to change the file.')
  }

  return (
    <Section
      title={t('Shared session files')}
      description={t(
        'Session files on a network drive that several people use, shown below your own sessions. They contain no passwords. Editing is offered only if you have write permission on the file.'
      )}
    >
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
    </Section>
  )
}

/* ------------------------------------------------------------------ */

const AUTO_LOCK_MINUTES = [0, 5, 15, 30, 60, 240]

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
    <Section title={t('Passwords')}>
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
        {state === 'off' && (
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
      {state !== 'off' && (
        <Row label={t('Lock automatically')} hint={t('After this time without using a saved password')}>
          <Select
            value={settings.masterPasswordAutoLock}
            onChange={(e) => set('masterPasswordAutoLock', Number(e.target.value))}
            className="w-44"
            data-testid="vault-autolock"
          >
            {AUTO_LOCK_MINUTES.map((m) => (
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

function TerminalTab() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()

  return (
    <>
      <Section title={t('Appearance')}>
        <Row label={t('Colors')}>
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
          label={t('Font size')}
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
        <Row label={t('Line height')}>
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
        <Row label={t('Letter spacing')}>
          <Stepper
            value={settings.letterSpacing}
            label={`${formatNumber(settings.letterSpacing)} px`}
            min={LETTER_SPACING_MIN}
            max={LETTER_SPACING_MAX}
            onChange={(v) => set('letterSpacing', v)}
            testId="letter-spacing"
          />
        </Row>
        <Row label={t('Minimum contrast')} hint={t('Lightens or darkens text that is hard to read on its background.')}>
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
              <option value={settings.minimumContrastRatio}>{t('{ratio}:1', { ratio: formatNumber(settings.minimumContrastRatio, Number.isInteger(settings.minimumContrastRatio) ? 0 : 1) })}</option>
            )}
          </Select>
        </Row>
        <Row label="Cursor">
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
        <Switch label={t('Blinking cursor')} checked={settings.cursorBlink} onChange={(v) => set('cursorBlink', v)} />
      </Section>
      <LocalShellSection />
      <Section title={t('Behavior')}>
        <Switch label={t('Copy selected text automatically')} checked={settings.copyOnSelect} onChange={(v) => set('copyOnSelect', v)} />
        <Row label={t('Tab style')} hint={settings.tabStyle === 'tabs' ? t('Tabs side by side in each group') : t('Compact menu at the top left of each group')}>
          <Segmented
            value={settings.tabStyle}
            onChange={(v) => set('tabStyle', v)}
            options={[
              { value: 'tabs', label: t('Tabs') },
              { value: 'menu', label: t('Menu') }
            ]}
          />
        </Row>
        <Row label={t('Right click')} hint={settings.rightClickAction === 'paste' ? t('Right click pastes directly') : t('Copy, paste, search, split …')}>
          <Segmented
            value={settings.rightClickAction}
            onChange={(v) => set('rightClickAction', v)}
            options={[
              { value: 'menu', label: t('Context menu') },
              { value: 'paste', label: t('Paste') }
            ]}
          />
        </Row>
        <Switch
          label={t('Middle click pastes')}
          description={api.platform === 'linux' ? t('Pastes the most recently selected text, as is standard in Linux terminals') : t('Pastes the clipboard content')}
          checked={settings.middleClickPaste}
          onChange={(v) => set('middleClickPaste', v)}
        />
        <Row label={t('Scrollback lines')}>
          <Select value={String(settings.scrollback)} onChange={(e) => set('scrollback', Number(e.target.value))} className="w-32">
            {[1000, 5000, 10000, 50000, 100000].map((n) => (
              <option key={n} value={n}>
                {formatNumber(n)}
              </option>
            ))}
          </Select>
        </Row>
      </Section>
      <SessionLogSection />
    </>
  )
}

/** Session logs: terminal output written to files. */
function SessionLogSection() {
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
      title={t('Session logs')}
      description={t(
        'Logs contain all terminal output, which may include confidential data such as file contents. Keyboard input is not logged, so passwords entered at prompts that do not display the input are not included.'
      )}
    >
      <Switch
        label={t('Log all SSH sessions')}
        description={t('Writes the terminal output of every SSH session to a file. Sessions can override this in their properties.')}
        checked={settings.sessionLog}
        onChange={(v) => set('sessionLog', v)}
      />
      <Switch label={t('Log local terminals')} checked={settings.sessionLogLocal} onChange={(v) => set('sessionLogLocal', v)} />
      <Row label={t('Folder')} hint={settings.sessionLogDir || defaultDir}>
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
        label={t('File name')}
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
      <Row
        label={t('Format')}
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
        <Switch
          label={t('Time stamp on every line')}
          checked={settings.sessionLogTimestamps}
          onChange={(v) => set('sessionLogTimestamps', v)}
        />
      )}
      <Row label={t('Maximum file size')} hint={t('When this size is reached, the log continues in a new file.')}>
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
    </Section>
  )
}

/** Shell for new local terminals. */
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

/** File browser: what a double-click on a file does, and which terminal editor opens files. */
function FileBrowserSection() {
  const fileAction = useSettings((s) => s.settings.sftpFileAction)
  const editor = useSettings((s) => s.settings.terminalEditor)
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
    <Section title={t('File browser')}>
      <Row label={t('Double-click on a file')}>
        <Select
          className="w-48"
          data-testid="sftp-file-action"
          value={fileAction}
          onChange={(e) => set('sftpFileAction', e.target.value === 'download' ? 'download' : 'editor')}
        >
          <option value="editor">{t('Open in terminal editor')}</option>
          <option value="download">{t('Download')}</option>
        </Select>
      </Row>
      <Row label={t('Terminal editor')} hint={t('Runs on the host in a new tab. The tab closes when the editor exits.')}>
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
    <>
      <Row
        label={t('Font')}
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
        <Row label={t('Font name')} hint={t('Enter the name of an installed font.')}>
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
    </>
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
    <Section title={t('Local terminal')}>
      <Row
        label={t('Shell')}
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

/** Default username of one protocol; offers to switch sessions that set the old or new name explicitly. */
function DefaultUsernameRow({ protocol }: { protocol: Protocol }) {
  const key = protocol === 'rdp' ? 'rdpDefaultUsername' : 'defaultUsername'
  const value = useSettings((s) => s.settings[key])
  const set = useSet()
  const [draft, setDraft] = useState(value)

  const commit = async (): Promise<void> => {
    const next = draft.trim()
    const prev = value.trim()
    if (next === prev) return
    set(key, next)
    const candidates = [prev, next].filter(Boolean)
    const affected = allSessions(useSessions.getState().tree).filter(
      (s) => s.config.protocol === protocol && candidates.includes(s.config.username.trim())
    )
    if (affected.length === 0) return
    const names = [...new Set(affected.map((s) => `“${s.config.username.trim()}”`))].join(t(' or '))
    const ok = await confirmDialog({
      title:
        affected.length === 1
          ? t('1 session has {names} set explicitly', { names })
          : t('{count} sessions have {names} set explicitly', { count: affected.length, names }),
      message: t('Switch them to the default username? Future changes to the default will then apply to them automatically.'),
      confirmLabel: t('Use default'),
      cancelLabel: t('Keep as is')
    })
    if (ok) {
      const n = useSessions.getState().useDefaultUsernameFor(candidates, protocol)
      toast.success(n === 1 ? t('1 session now uses the default username') : t('{count} sessions now use the default username', { count: n }))
    }
  }

  return (
    <Row
      label={t('Default username')}
      hint={
        protocol === 'rdp'
          ? t('Applies to all RDP sessions without a specific username. If empty, the username is requested when connecting.')
          : t('Applies to all SSH sessions without a specific username. If empty, the username is requested when connecting.')
      }
    >
      <Input
        className="w-56"
        value={draft}
        placeholder={t('Not set')}
        data-testid={protocol === 'rdp' ? 'rdp-default-username' : 'default-username'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          // Swallow Enter completely: otherwise the rest of the key press triggers
          // the preselected button of the following confirmation.
          e.preventDefault()
          e.currentTarget.blur()
        }}
      />
    </Row>
  )
}

function SshTab() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [socketDraft, setSocketDraft] = useState(settings.agentSocket)
  const [status, setStatus] = useState<AgentStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [localKeys, setLocalKeys] = useState<string[]>([])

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
      <Section title={t('Username')}>
        <DefaultUsernameRow protocol="ssh" />
      </Section>

      <Section
        title={t('SSH agent')}
        description={t('Sessions that use “SSH agent” authentication first try the system agent and then the keys added to LinTerm below.')}
      >
        <Switch
          label={t('Use system agent')}
          description={t('For example GNOME Keyring, ssh-agent, 1Password or KeePassXC')}
          checked={settings.agentUseSystem}
          onChange={(v) => set('agentUseSystem', v)}
        />
        {settings.agentUseSystem && (
          <>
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
            <Row label={t('Socket path')} hint={t('Leave empty to detect automatically')}>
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
          </>
        )}
      </Section>

      <Section title={t('Fallback')}>
        <Switch
          label={t('Try default keys from ~/.ssh')}
          description={t('As in OpenSSH, id_ed25519, id_ecdsa and id_rsa are tried if the agent provides no suitable key. Passphrases are requested once.')}
          checked={settings.agentTryDefaultKeys}
          onChange={(v) => set('agentTryDefaultKeys', v)}
        />
      </Section>

      <Section
        title={t('Keys in LinTerm')}
        description={t('Available without a system agent. Passphrases are saved encrypted with the master password.')}
      >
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
        </div>
        {suggestions.length > 0 && (
          <div className="border-t border-line py-2">
            <div className="mb-1 text-xs text-fg-3">{t('Found in ~/.ssh:')}</div>
            {suggestions.map((p) => (
              <div key={p} className="flex items-center gap-2 py-0.5">
                <KeyRound size={13} className="shrink-0 text-fg-3" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{p}</span>
                <button type="button" className={cn('text-xs font-medium text-accent hover:underline')} onClick={() => void addKey(p)}>
                  {t('Add')}
                </button>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  )
}

/* ------------------------------------------------------------------ */

function RdpTab() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  return (
    <>
      <Section title={t('Username')}>
        <DefaultUsernameRow protocol="rdp" />
      </Section>

      <Section
        title={t('Two-factor authentication')}
        description={t(
          'Some two-factor solutions for Windows expect the one-time token as part of the username or password. LinTerm can ask for the token on every connection and add it. The token is not saved.'
        )}
      >
        <Switch
          label={t('Ask for a two-factor token')}
          description={t('Applies to RDP sessions with password login. Each session can override this setting.')}
          checked={settings.rdpToken}
          onChange={(v) => set('rdpToken', v)}
        />
      </Section>

      {settings.rdpToken && (
        <Section title={t('Token format')} description={t('Used by all sessions that ask for a token, unless a session sets its own format.')}>
          <RdpTokenFormatEditor
            value={settings.rdpTokenFormat}
            onChange={(v) => set('rdpTokenFormat', v)}
            exampleUser={settings.rdpDefaultUsername}
            testId="rdp-token-format"
          />
        </Section>
      )}
    </>
  )
}
