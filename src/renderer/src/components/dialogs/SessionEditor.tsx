import { CheckCircle2, ChevronRight, KeyRound, XCircle } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { AgentStatus } from '@shared/types'
import type { SessionLogMode } from '@shared/sessionLog'
import { findNode, folderPath, newId } from '@shared/tree'
import {
  credentialById,
  credentialLabel,
  defaultCredentialFor,
  loginProtocol,
  RDP_RESOLUTIONS,
  SESSION_COLORS,
  type AuthMethod,
  type Protocol,
  type RdpResolution,
  type RdpTokenFormat,
  type RdpTokenMode,
  type SessionColor,
  type SessionConfig
} from '@shared/types'
import { api, cn, SESSION_COLOR_HEX, SESSION_COLOR_LABEL } from '@/lib/util'
import { useDialogs, type SessionEditorTarget } from '@/stores/dialogs'
import { useCombinedTree } from '@/stores/shared'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { Button, Checkbox, Field, Input, Modal, Segmented, Select, Switch } from '../ui'
import { RdpTokenFormatEditor } from './RdpTokenFormatEditor'
import { DEFAULT_KEEPALIVE_SEC, displayOptions, filesOptions, notesOptions, sessionLogOptions, terminalOptions, tokenOptions, type OptionGroupSummary } from '@shared/sessionOptions'
import { t } from '@shared/i18n'

interface FormState {
  protocol: Protocol
  domain: string
  rdpResolution: RdpResolution
  rdpClipboard: boolean
  rdpShareHome: boolean
  /** RDP: sign in on the logon screen of the server instead of with a password */
  rdpServerLogon: boolean
  rdpToken: RdpTokenMode
  /** RDP: own token format instead of the one from the settings */
  rdpTokenOwnFormat: boolean
  rdpTokenFormat: RdpTokenFormat | null
  name: string
  host: string
  port: string
  username: string
  auth: AuthMethod
  keyPath: string
  color: SessionColor
  keepaliveSec: string
  startDir: string
  startCommand: string
  notes: string
  /** SSH: write a session log ('default' as in the settings) */
  sessionLog: SessionLogMode
  password: string
  /** gespeichertes Passwort/Passphrase entfernen */
  clearSecret: boolean
  /** '' default credentials of the protocol, OWN_LOGIN the username of the session, else the ID of a credential profile */
  login: string
}

/** Login mode of a session with its own username */
const OWN_LOGIN = '\u0000own'

const EMPTY: FormState = {
  protocol: 'ssh',
  domain: '',
  rdpResolution: 'dynamic',
  rdpClipboard: true,
  rdpShareHome: false,
  rdpServerLogon: false,
  rdpToken: 'default',
  rdpTokenOwnFormat: false,
  rdpTokenFormat: null,
  name: '',
  host: '',
  port: '22',
  username: '',
  auth: 'password',
  keyPath: '',
  color: 'none',
  keepaliveSec: String(DEFAULT_KEEPALIVE_SEC),
  startDir: '',
  startCommand: '',
  notes: '',
  sessionLog: 'default',
  password: '',
  clearSecret: false,
  login: ''
}

/** Erkennt Eingaben wie "user@host:2222" im Host-Feld. */
function parseHostInput(v: string): { host: string; username?: string; port?: string } {
  const m = /^(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$/.exec(v.trim())
  if (!m) return { host: v }
  return { username: m[1], host: m[2]!.replace(/^\[|\]$/g, ''), port: m[3] }
}

/** Username of the session itself; `defaultUser`: shown while empty (no credential selection in the editor) */
function UsernameField({
  form,
  set,
  defaultUser,
  isRdp,
  error,
  askWhenEmpty
}: {
  form: FormState
  set: <K extends keyof FormState>(key: K, value: FormState[K]) => void
  defaultUser: string
  isRdp: boolean
  error: string | null
  /** An empty username is requested when connecting */
  askWhenEmpty: boolean
}) {
  return (
    <Field label={t('Username')} error={error} hint={form.username.trim() ? undefined : defaultUser ? t('Leave empty to use the default from the settings') : undefined}>
      <Input
        value={form.username}
        invalid={!!error}
        placeholder={
          defaultUser
            ? t('Default ({user})', { user: defaultUser })
            : isRdp && form.rdpServerLogon
              ? t('Optional')
              : askWhenEmpty
                ? t('Leave empty to be asked when connecting')
                : ''
        }
        data-testid="session-username"
        onChange={(e) => set('username', e.target.value)}
      />
    </Field>
  )
}

export function SessionEditor() {
  const target = useDialogs((s) => s.sessionEditor)
  const close = useDialogs((s) => s.closeSessionEditor)
  return target ? <EditorForm key={JSON.stringify(target)} target={target} onClose={close} /> : null
}

function EditorForm({ target, onClose }: { target: SessionEditorTarget; onClose: () => void }) {
  const tree = useCombinedTree(useSessions((s) => s.tree))
  const existing = target.mode === 'edit' ? findNode(tree, target.sessionId) : undefined
  const session = existing?.kind === 'session' ? existing : undefined
  const [form, setForm] = useState<FormState>(() => {
    if (session) {
      const c = session.config
      return {
        ...EMPTY,
        protocol: c.protocol,
        domain: c.domain ?? '',
        rdpResolution: c.rdpResolution,
        rdpClipboard: c.rdpClipboard,
        rdpShareHome: c.rdpShareHome,
        rdpServerLogon: c.rdpServerLogon === true,
        rdpToken: c.rdpToken ?? 'default',
        rdpTokenOwnFormat: c.rdpTokenFormat !== undefined,
        rdpTokenFormat: c.rdpTokenFormat ?? null,
        name: session.name,
        host: c.host,
        port: String(c.port),
        username: c.username,
        auth: c.auth,
        keyPath: c.keyPath ?? '',
        color: c.color,
        keepaliveSec: String(c.keepaliveSec),
        startDir: c.startDir ?? '',
        startCommand: c.startCommand ?? '',
        notes: c.notes ?? '',
        sessionLog: c.sessionLog ?? 'default',
        login: c.credential && credentialById(useSettings.getState().settings, c.credential) ? c.credential : c.username.trim() ? OWN_LOGIN : ''
      }
    }
    const pre = target.mode === 'create' ? target.prefill : undefined
    return { ...EMPTY, host: pre?.host ?? '', port: String(pre?.port ?? 22), username: pre?.username ?? '', login: pre?.username ? OWN_LOGIN : '' }
  })
  const globalLog = useSettings((s) => s.settings.sessionLog)
  const [touched, setTouched] = useState(false)
  const [saved, setSaved] = useState<{ password: boolean; passphrase: boolean }>({ password: false, passphrase: false })

  useEffect(() => {
    if (session) void api.secrets.has(session.id).then(setSaved)
  }, [session])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void => setForm((f) => ({ ...f, [key]: value }))

  const isRdp = form.protocol === 'rdp'
  const isSftp = form.protocol === 'sftp'
  const profiles = useSettings((s) => s.settings.credentials)
  const defaultProfile = useSettings((s) => defaultCredentialFor(s.settings, loginProtocol(form.protocol)))
  // Sessions in shared files are used by other people too: they cannot refer to personal credential profiles
  const sharedId = session?.id ?? (target.mode === 'create' ? target.parentId : null) ?? ''
  const isShared = sharedId.startsWith('shared:')
  const selectable = isShared ? [] : profiles
  // Without any credentials the editor shows only the username, as in earlier versions (empty: default or ask)
  const showLoginSelect = profiles.length > 0
  const loginMode = !showLoginSelect ? OWN_LOGIN : form.login !== OWN_LOGIN && form.login && !selectable.some((p) => p.id === form.login) ? '' : form.login
  const loginProfile = loginMode === OWN_LOGIN ? null : loginMode ? (profiles.find((p) => p.id === loginMode) ?? null) : defaultProfile
  const resolvedUser = loginMode === OWN_LOGIN ? form.username.trim() || (showLoginSelect ? '' : (defaultProfile?.username ?? '')) : (loginProfile?.username ?? '')
  const globalToken = useSettings((s) => s.settings.rdpToken)
  const globalTokenFormat = useSettings((s) => s.settings.rdpTokenFormat)
  const tokenAvailable = isRdp && !form.rdpServerLogon
  const tokenOn = tokenAvailable && (form.rdpToken === 'on' || (form.rdpToken === 'default' && globalToken))
  const port = Number(form.port)
  const keepalive = Number(form.keepaliveSec)
  const errors = {
    host: !form.host.trim() ? t('Enter a host.') : /\s/.test(form.host.trim()) ? t('The host must not contain spaces.') : null,
    port: !Number.isInteger(port) || port < 1 || port > 65535 ? t('The port must be between 1 and 65535.') : null,
    keyPath: !isRdp && form.auth === 'key' && !form.keyPath.trim() ? t('Select a key file.') : null,
    keepalive: !Number.isInteger(keepalive) || keepalive < 0 || keepalive > 3600 ? t('Enter a value from 0 to 3600.') : null,
    username:
      showLoginSelect && loginMode === OWN_LOGIN && !form.username.trim() && !(isRdp && form.rdpServerLogon) ? t('Enter a username.') : null
  }
  const valid = !Object.values(errors).some(Boolean)

  // RDP: password, unless the user signs in on the logon screen of the server
  const secretKind = isRdp ? (form.rdpServerLogon ? null : 'password') : form.auth === 'password' ? 'password' : form.auth === 'key' ? 'passphrase' : null
  const hasSavedSecret = secretKind ? saved[secretKind] && !form.clearSecret : false

  const submit = async (connect: boolean): Promise<void> => {
    setTouched(true)
    if (!valid) return
    const config: SessionConfig = {
      protocol: form.protocol,
      host: form.host.trim(),
      port,
      username: loginMode === OWN_LOGIN ? form.username.trim() : '',
      credential: loginMode && loginMode !== OWN_LOGIN ? loginMode : undefined,
      auth: isRdp ? 'password' : form.auth,
      keyPath: !isRdp && form.auth === 'key' ? form.keyPath.trim() : undefined,
      domain: isRdp && form.domain.trim() ? form.domain.trim() : undefined,
      // „Vollbild“ älterer Sessions → an den Tab anpassen
      rdpResolution: form.rdpResolution === 'fullscreen' ? 'dynamic' : form.rdpResolution,
      rdpClipboard: form.rdpClipboard,
      rdpShareHome: form.rdpShareHome,
      rdpServerLogon: isRdp && form.rdpServerLogon ? true : undefined,
      rdpToken: tokenAvailable && form.rdpToken !== 'default' ? form.rdpToken : undefined,
      rdpTokenFormat: tokenAvailable && form.rdpToken !== 'off' && form.rdpTokenOwnFormat ? (form.rdpTokenFormat ?? globalTokenFormat) : undefined,
      color: form.color,
      keepaliveSec: keepalive,
      startDir: form.startDir.trim() || undefined,
      startCommand: isSftp ? undefined : form.startCommand.trim() || undefined,
      notes: form.notes.trim() || undefined,
      sessionLog: form.protocol === 'ssh' && form.sessionLog !== 'default' ? form.sessionLog : undefined
    }
    const name = form.name.trim() || config.host
    const store = useSessions.getState()
    let id: string
    if (session) {
      id = session.id
      store.updateSession(id, name, config)
    } else {
      id = store.addSession(target.mode === 'create' ? target.parentId : null, name, config, newId())
    }

    // Passwörter verwalten
    if (secretKind) {
      const other = secretKind === 'password' ? 'passphrase' : 'password'
      if (saved[other]) await api.secrets.remove(id, other)
      if (form.clearSecret) await api.secrets.remove(id, secretKind)
      if (form.password) {
        const r = await api.secrets.set(id, secretKind, form.password)
        if (!r.ok) toast.error(t('Password could not be saved'), r.error)
      }
    } else if (saved.password || saved.passphrase) {
      await api.secrets.remove(id)
    }

    onClose()
    if (connect) useTabs.getState().openSession(id)
  }

  const folder = target.mode === 'create' && target.parentId ? findNode(tree, target.parentId) : undefined
  const location = folder ? [...folderPath(tree, folder.id), folder.name].join(' / ') : null

  return (
    <Modal
      open
      onClose={onClose}
      width={520}
      title={session ? t('Edit session') : t('New session')}
      description={location ? t('In folder: {path}', { path: location }) : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} className="mr-auto">
            {t('Cancel')}
          </Button>
          <Button onClick={() => void submit(false)} data-testid="session-save">
            {t('Save')}
          </Button>
          <Button variant="primary" onClick={() => void submit(true)} data-testid="session-save-connect">
            {t('Save and connect')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        <Field label={t('Connection type')} group>
          <Segmented<Protocol>
            // Three labels of different length
            className="[&>button]:flex-auto"
            value={form.protocol}
            onChange={(v) =>
              setForm((f) => ({
                ...f,
                protocol: v,
                // Standard-Port mitwechseln, solange er nicht angepasst wurde
                port: v === 'rdp' && f.port === '22' ? '3389' : v !== 'rdp' && f.port === '3389' ? '22' : f.port
              }))
            }
            options={[
              { value: 'ssh', label: t('SSH (terminal)') },
              { value: 'sftp', label: t('SFTP (files)') },
              { value: 'rdp', label: t('RDP (Remote Desktop)') }
            ]}
          />
        </Field>

        <div className="grid grid-cols-[1fr_88px] gap-3">
          <Field label={t('Host')} error={touched ? errors.host : null} hint={t('Entries in the format “user@host:port” are split automatically.')}>
            <Input
              autoFocus
              value={form.host}
              placeholder="server.example.com"
              invalid={touched && !!errors.host}
              data-testid="session-host"
              onChange={(e) => set('host', e.target.value)}
              onBlur={() => {
                const parsed = parseHostInput(form.host)
                if (parsed.host !== form.host.trim() && (parsed.username || parsed.port)) {
                  setForm((f) => ({
                    ...f,
                    host: parsed.host,
                    username: parsed.username ?? f.username,
                    login: parsed.username ? OWN_LOGIN : f.login,
                    port: parsed.port ?? f.port
                  }))
                }
              }}
            />
          </Field>
          <Field label={t('Port')} error={touched ? errors.port : null}>
            <Input value={form.port} inputMode="numeric" invalid={touched && !!errors.port} data-testid="session-port" onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {showLoginSelect ? (
            <Field label={t('Credentials')}>
              <Select value={loginMode} onChange={(e) => set('login', e.target.value)} data-testid="session-login">
                <option value="">
                  {defaultProfile ? t('Default ({name})', { name: credentialLabel(defaultProfile) }) : t('Default (not set)')}
                </option>
                {selectable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {credentialLabel(p)}
                  </option>
                ))}
                <option value={OWN_LOGIN}>{t('Username of this session')}</option>
              </Select>
            </Field>
          ) : (
            <UsernameField form={form} set={set} defaultUser={defaultProfile?.username ?? ''} isRdp={isRdp} error={null} askWhenEmpty />
          )}
          <Field label={t('Display name')}>
            <Input value={form.name} placeholder={form.host || t('Optional')} data-testid="session-name" onChange={(e) => set('name', e.target.value)} />
          </Field>
        </div>

        {(isRdp || (showLoginSelect && loginMode === OWN_LOGIN)) && (
          <div className="grid grid-cols-2 gap-3">
            {showLoginSelect && loginMode === OWN_LOGIN && (
              <UsernameField form={form} set={set} defaultUser="" isRdp={isRdp} error={touched ? errors.username : null} askWhenEmpty={false} />
            )}
            {isRdp && (
              <Field label={t('Domain')} hint={loginProfile?.domain ? undefined : t('Optional, e.g. COMPANY')}>
                <Input
                  value={form.domain}
                  placeholder={loginProfile?.domain ? t('From the credentials ({domain})', { domain: loginProfile.domain }) : ''}
                  onChange={(e) => set('domain', e.target.value)}
                  data-testid="session-domain"
                />
              </Field>
            )}
          </div>
        )}

        {isRdp && (
          <Field
            label={t('Login')}
            group
            hint={
              form.rdpServerLogon
                ? t(
                    'Sign in on the logon screen of the server, for example with two-factor authentication. LinTerm does not request a password and does not use network level authentication (NLA). The server must allow connections without NLA.'
                  )
                : undefined
            }
          >
            <Segmented<'password' | 'server'>
              value={form.rdpServerLogon ? 'server' : 'password'}
              onChange={(v) => setForm((f) => ({ ...f, rdpServerLogon: v === 'server', password: '', clearSecret: false }))}
              options={[
                { value: 'password', label: t('Password') },
                { value: 'server', label: t('Server logon screen') }
              ]}
            />
          </Field>
        )}

        {!isRdp && <Field label={t('Login')} group>
          <Segmented<AuthMethod>
            value={form.auth}
            onChange={(v) => setForm((f) => ({ ...f, auth: v, password: '', clearSecret: false }))}
            options={[
              { value: 'password', label: t('Password') },
              { value: 'key', label: t('SSH key') },
              { value: 'agent', label: t('SSH agent') }
            ]}
          />
        </Field>}

        {!isRdp && form.auth === 'key' && (
          <Field label={t('Private key file')} error={touched ? errors.keyPath : null}>
            <div className="flex gap-2">
              <Input value={form.keyPath} placeholder="~/.ssh/id_ed25519" invalid={touched && !!errors.keyPath} onChange={(e) => set('keyPath', e.target.value)} />
              <Button
                onClick={async () => {
                  const p = await api.dialog.pickKeyFile()
                  if (p) set('keyPath', p)
                }}
              >
                <KeyRound size={13} /> {t('Browse …')}
              </Button>
            </div>
          </Field>
        )}

        {!isRdp && form.auth === 'agent' && <AgentHint />}

        {secretKind && (
          <Field
            label={secretKind === 'password' ? t('Password') : t('Key passphrase')}
            hint={
              hasSavedSecret
                ? t('Saved encrypted with the master password. Enter a new value to replace it.')
                : secretKind === 'password' && loginMode !== OWN_LOGIN && loginProfile
                  ? t('Optional. Leave empty to use the password of the credentials.')
                  : t('Optional. Saved encrypted with the master password. Leave empty to be asked when connecting.')
            }
          >
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={form.password}
                placeholder={hasSavedSecret ? `••••••••  (${t('saved')})` : secretKind === 'passphrase' ? t('Required only for encrypted keys') : ''}
                data-testid="session-password"
                onChange={(e) => set('password', e.target.value)}
              />
              {hasSavedSecret && (
                <Button variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, clearSecret: true, password: '' }))}>
                  {t('Remove')}
                </Button>
              )}
            </div>
          </Field>
        )}

        <Field label={t('Color')} group>
          <div className="flex items-center gap-2">
            {SESSION_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={t(SESSION_COLOR_LABEL[c])}
                title={t(SESSION_COLOR_LABEL[c])}
                onClick={() => set('color', c)}
                className={cn(
                  'flex h-[18px] w-[18px] items-center justify-center rounded-full transition-transform hover:scale-110',
                  form.color === c && 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--bg-elevated)]',
                  c === 'none' && 'border border-line-strong'
                )}
                style={{ background: SESSION_COLOR_HEX[c] ?? 'transparent' }}
              >
                {c === 'none' && <span className="h-px w-3 rotate-45 bg-fg-3" />}
              </button>
            ))}
          </div>
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-fg-2">{t('Options')}</span>
          {!isRdp && (
            <OptionGroup
              id={isSftp ? 'files' : 'terminal'}
              title={isSftp ? t('Files') : t('Terminal')}
              info={isSftp ? filesOptions(form) : terminalOptions(form)}
              open={touched && !!errors.keepalive}
            >
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('Start directory')} hint={t('Opened after login')}>
                  <Input value={form.startDir} placeholder="~/projects" data-testid="session-start-dir" onChange={(e) => set('startDir', e.target.value)} />
                </Field>
                <Field label={t('Keepalive (seconds)')} error={errors.keepalive} hint={t('Enter 0 to turn keepalive off.')}>
                  <Input
                    value={form.keepaliveSec}
                    inputMode="numeric"
                    data-testid="session-keepalive"
                    onChange={(e) => set('keepaliveSec', e.target.value.replace(/\D/g, ''))}
                  />
                </Field>
              </div>
              {!isSftp && (
                <Field label={t('Start command')} hint={t('Runs after login, for example “tmux attach || tmux”')}>
                  <Input value={form.startCommand} data-testid="session-start-command" onChange={(e) => set('startCommand', e.target.value)} />
                </Field>
              )}
            </OptionGroup>
          )}
          {form.protocol === 'ssh' && (
            <OptionGroup id="log" title={t('Session log')} info={sessionLogOptions(form, globalLog)}>
              <Field
                label={t('Session log')}
                hint={
                  form.sessionLog === 'default' ? (
                    t('Writes the terminal output to a file. The folder and format are set in the settings.')
                  ) : (
                    <InheritHint value={globalLog ? t('Log') : t('Do not log')} onReset={() => set('sessionLog', 'default')} />
                  )
                }
              >
                <Select value={form.sessionLog} onChange={(e) => set('sessionLog', e.target.value as SessionLogMode)} data-testid="session-log-mode">
                  <option value="default">{globalLog ? t('As in the settings: log') : t('As in the settings: do not log')}</option>
                  <option value="on">{t('Log')}</option>
                  <option value="off">{t('Do not log')}</option>
                </Select>
              </Field>
            </OptionGroup>
          )}
          {isRdp && (
            <OptionGroup id="display" title={t('Display')} info={displayOptions(form)}>
              <Field label={t('Resolution')}>
                <Select value={form.rdpResolution} data-testid="session-rdp-resolution" onChange={(e) => set('rdpResolution', e.target.value as RdpResolution)}>
                  {RDP_RESOLUTIONS.filter((r) => r !== 'fullscreen').map((r) => (
                    <option key={r} value={r}>
                      {r === 'dynamic' ? t('Fit to tab') : r.replace('x', ' × ')}
                    </option>
                  ))}
                </Select>
              </Field>
              <Switch label={t('Share clipboard')} checked={form.rdpClipboard} onChange={(v) => set('rdpClipboard', v)} />
            </OptionGroup>
          )}
          {tokenAvailable && (
            <OptionGroup id="token" title={t('Two-factor token')} info={tokenOptions(form, globalToken)}>
            {tokenAvailable && (
              <Field
                label={t('Two-factor token')}
                hint={
                  form.rdpToken !== 'default' ? (
                    <InheritHint value={globalToken ? t('Ask for a token') : t('Do not ask')} onReset={() => set('rdpToken', 'default')} />
                  ) : tokenOn ? (
                    t('Requested on every connection and added to the username or password. The token is not saved.')
                  ) : undefined
                }
              >
                <Select value={form.rdpToken} onChange={(e) => set('rdpToken', e.target.value as RdpTokenMode)} data-testid="session-rdp-token">
                  <option value="default">{globalToken ? t('As in the settings: ask for a token') : t('As in the settings: do not ask')}</option>
                  <option value="on">{t('Ask for a token')}</option>
                  <option value="off">{t('Do not ask')}</option>
                </Select>
              </Field>
            )}

            {tokenOn && (
              <div className="flex flex-col gap-1">
                <Checkbox
                  checked={form.rdpTokenOwnFormat}
                  onChange={(v) => setForm((f) => ({ ...f, rdpTokenOwnFormat: v, rdpTokenFormat: f.rdpTokenFormat ?? globalTokenFormat }))}
                  label={t('Use a different token format for this session')}
                />
                {form.rdpTokenOwnFormat && (
                  <div className="rounded-lg bg-window px-3 py-1">
                    <RdpTokenFormatEditor
                      value={form.rdpTokenFormat ?? globalTokenFormat}
                      onChange={(v) => set('rdpTokenFormat', v)}
                      exampleUser={resolvedUser}
                      testId="session-rdp-token-format"
                    />
                  </div>
                )}
              </div>
            )}
            </OptionGroup>
          )}
          <OptionGroup id="notes" title={t('Notes')} info={notesOptions(form)}>
            <Field label={t('Notes')}>
              <textarea
                value={form.notes}
                onChange={(e) => set('notes', e.target.value)}
                rows={3}
                data-testid="session-notes"
                className="w-full resize-none rounded-md border border-line-strong bg-input px-2 py-1 text-[13px] focus:border-accent focus:shadow-[var(--focus-ring)]"
              />
            </Field>
          </OptionGroup>
        </div>
        {/* Enter im Formular speichert */}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/** Kurzer Hinweis, was bei „SSH-Agent“ verwendet wird. */
function AgentHint() {
  const useSystem = useSettings((s) => s.settings.agentUseSystem)
  const keyCount = useSettings((s) => s.settings.agentKeys.length)
  const [status, setStatus] = useState<AgentStatus | null>(null)
  useEffect(() => {
    if (useSystem) void api.agent.status().then(setStatus)
  }, [useSystem])

  const systemOk = useSystem && !!status?.socket && !status.error
  const nothing = !systemOk && keyCount === 0 && (!useSystem || status !== null)
  const parts: string[] = []
  if (systemOk) parts.push(t('system agent ({count} keys)', { count: status!.identities.length }))
  if (keyCount > 0) parts.push(keyCount === 1 ? t('1 key from LinTerm') : t('{count} keys from LinTerm', { count: keyCount }))

  return (
    <div className={cn('flex items-start gap-2 rounded-lg p-2.5 text-xs', nothing ? 'bg-danger/10' : 'bg-window')}>
      {nothing ? <XCircle size={14} className="mt-px shrink-0 text-danger" /> : <CheckCircle2 size={14} className="mt-px shrink-0 text-success" />}
      <span className="flex-1 text-fg-2">
        {nothing ? t('No SSH agent was found and no keys have been added to LinTerm.') : t('Uses: {list}', { list: parts.join(' + ') || t('searching …') })}
      </span>
      <button type="button" className="shrink-0 font-medium text-accent hover:underline" onClick={() => useDialogs.getState().setSettingsOpen(true, 'ssh')}>
        {t('Configure …')}
      </button>
    </div>
  )
}

/** Collapsible group of rarely changed session options; the header summarizes the values */
function OptionGroup({ id, title, info, open: forceOpen = false, children }: { id: string; title: string; info: OptionGroupSummary; open?: boolean; children: ReactNode }) {
  // Groups with own values start open, so they are visible when editing the session
  const [open, setOpen] = useState(info.customized)
  const expanded = open || forceOpen
  return (
    <div className="rounded-lg border border-line bg-window" data-testid={`session-options-${id}`}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setOpen(!expanded)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px]"
        data-testid={`session-options-${id}-toggle`}
      >
        <ChevronRight size={13} className={cn('shrink-0 text-fg-3 transition-transform', expanded && 'rotate-90')} />
        <span className="font-medium">{title}</span>
        <span className="ml-auto flex min-w-0 items-center gap-2">
          {info.customized && (
            <span className="shrink-0 rounded border border-accent/40 bg-accent/10 px-1.5 text-[11px] text-accent">{t('Customized')}</span>
          )}
          {!expanded && <span className="truncate text-xs text-fg-3">{info.summary}</span>}
        </span>
      </button>
      {expanded && <div className="flex flex-col gap-3 border-t border-line px-3 pt-2.5 pb-3">{children}</div>}
    </div>
  )
}

/** Shown below a value that overrides the settings: what the settings say, and a way back to them */
function InheritHint({ value, onReset }: { value: string; onReset: () => void }) {
  return (
    <span data-testid="inherit-hint">
      {t('Settings: {value}', { value })} ·{' '}
      <button type="button" className="font-medium text-accent hover:underline" onClick={onReset}>
        {t('Use settings')}
      </button>
    </span>
  )
}
