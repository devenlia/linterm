import { CheckCircle2, ChevronRight, KeyRound, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentStatus } from '@shared/types'
import { findNode, folderPath, newId } from '@shared/tree'
import { defaultUsernameFor, RDP_RESOLUTIONS, SESSION_COLORS, type AuthMethod, type Protocol, type RdpResolution, type SessionColor, type SessionConfig } from '@shared/types'
import { api, cn, SESSION_COLOR_HEX, SESSION_COLOR_LABEL } from '@/lib/util'
import { useDialogs, type SessionEditorTarget } from '@/stores/dialogs'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { Button, Field, Input, Modal, Segmented, Select, Switch } from '../ui'
import { t } from '@shared/i18n'

interface FormState {
  protocol: Protocol
  domain: string
  rdpResolution: RdpResolution
  rdpClipboard: boolean
  rdpShareHome: boolean
  /** RDP: sign in on the logon screen of the server instead of with a password */
  rdpServerLogon: boolean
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
  password: string
  /** gespeichertes Passwort/Passphrase entfernen */
  clearSecret: boolean
}

const EMPTY: FormState = {
  protocol: 'ssh',
  domain: '',
  rdpResolution: 'dynamic',
  rdpClipboard: true,
  rdpShareHome: false,
  rdpServerLogon: false,
  name: '',
  host: '',
  port: '22',
  username: '',
  auth: 'password',
  keyPath: '',
  color: 'none',
  keepaliveSec: '30',
  startDir: '',
  startCommand: '',
  notes: '',
  password: '',
  clearSecret: false
}

/** Erkennt Eingaben wie "user@host:2222" im Host-Feld. */
function parseHostInput(v: string): { host: string; username?: string; port?: string } {
  const m = /^(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$/.exec(v.trim())
  if (!m) return { host: v }
  return { username: m[1], host: m[2]!.replace(/^\[|\]$/g, ''), port: m[3] }
}

export function SessionEditor() {
  const target = useDialogs((s) => s.sessionEditor)
  const close = useDialogs((s) => s.closeSessionEditor)
  return target ? <EditorForm key={JSON.stringify(target)} target={target} onClose={close} /> : null
}

function EditorForm({ target, onClose }: { target: SessionEditorTarget; onClose: () => void }) {
  const tree = useSessions((s) => s.tree)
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
        notes: c.notes ?? ''
      }
    }
    const pre = target.mode === 'create' ? target.prefill : undefined
    return { ...EMPTY, host: pre?.host ?? '', port: String(pre?.port ?? 22), username: pre?.username ?? '' }
  })
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [touched, setTouched] = useState(false)
  const [saved, setSaved] = useState<{ password: boolean; passphrase: boolean }>({ password: false, passphrase: false })
  const [keyringOk, setKeyringOk] = useState(true)

  useEffect(() => {
    void api.secrets.info().then((i) => setKeyringOk(i.available))
    if (session) void api.secrets.has(session.id).then(setSaved)
  }, [session])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void => setForm((f) => ({ ...f, [key]: value }))

  const isRdp = form.protocol === 'rdp'
  const defaultUser = useSettings((s) => defaultUsernameFor(s.settings, form.protocol))
  const port = Number(form.port)
  const keepalive = Number(form.keepaliveSec)
  const errors = {
    host: !form.host.trim() ? t('Enter a host.') : /\s/.test(form.host.trim()) ? t('The host must not contain spaces.') : null,
    port: !Number.isInteger(port) || port < 1 || port > 65535 ? t('The port must be between 1 and 65535.') : null,
    keyPath: !isRdp && form.auth === 'key' && !form.keyPath.trim() ? t('Select a key file.') : null,
    keepalive: !Number.isInteger(keepalive) || keepalive < 0 || keepalive > 3600 ? t('0 to 3600 seconds') : null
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
      username: form.username.trim(),
      auth: isRdp ? 'password' : form.auth,
      keyPath: !isRdp && form.auth === 'key' ? form.keyPath.trim() : undefined,
      domain: isRdp && form.domain.trim() ? form.domain.trim() : undefined,
      // „Vollbild“ älterer Sessions → an den Tab anpassen
      rdpResolution: form.rdpResolution === 'fullscreen' ? 'dynamic' : form.rdpResolution,
      rdpClipboard: form.rdpClipboard,
      rdpShareHome: form.rdpShareHome,
      rdpServerLogon: isRdp && form.rdpServerLogon ? true : undefined,
      color: form.color,
      keepaliveSec: keepalive,
      startDir: form.startDir.trim() || undefined,
      startCommand: form.startCommand.trim() || undefined,
      notes: form.notes.trim() || undefined
    }
    const name = form.name.trim() || config.host
    const store = useSessions.getState()
    let id: string
    if (session) {
      id = session.id
      store.updateSession(id, name, config)
    } else {
      id = newId()
      store.addSession(target.mode === 'create' ? target.parentId : null, name, config, id)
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
            value={form.protocol}
            onChange={(v) =>
              setForm((f) => ({
                ...f,
                protocol: v,
                // Standard-Port mitwechseln, solange er nicht angepasst wurde
                port: v === 'rdp' && f.port === '22' ? '3389' : v === 'ssh' && f.port === '3389' ? '22' : f.port
              }))
            }
            options={[
              { value: 'ssh', label: t('SSH (terminal)') },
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
          <Field label={t('Username')} hint={form.username.trim() ? undefined : defaultUser ? t('Leave empty to use the default from the settings') : undefined}>
            <Input
              value={form.username}
              placeholder={
                defaultUser
                  ? t('Default ({user})', { user: defaultUser })
                  : isRdp && form.rdpServerLogon
                    ? t('Optional')
                    : t('Leave empty to be asked when connecting')
              }
              data-testid="session-username"
              onChange={(e) => set('username', e.target.value)}
            />
          </Field>
          <Field label={t('Display name')}>
            <Input value={form.name} placeholder={form.host || t('Optional')} data-testid="session-name" onChange={(e) => set('name', e.target.value)} />
          </Field>
        </div>

        {isRdp && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Domain')} hint={t('Optional, e.g. COMPANY')}>
              <Input value={form.domain} onChange={(e) => set('domain', e.target.value)} data-testid="session-domain" />
            </Field>
            <Field label={t('Resolution')}>
              <Select value={form.rdpResolution} onChange={(e) => set('rdpResolution', e.target.value as RdpResolution)}>
                {RDP_RESOLUTIONS.filter((r) => r !== 'fullscreen').map((r) => (
                  <option key={r} value={r}>
                    {r === 'dynamic' ? t('Fit to tab') : r.replace('x', ' × ')}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {isRdp && (
          <div className="flex flex-col rounded-lg bg-window px-3 py-1">
            <Switch label={t('Share clipboard')} checked={form.rdpClipboard} onChange={(v) => set('rdpClipboard', v)} />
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
              !keyringOk
                ? t('No keyring available. Requested on every connection.')
                : hasSavedSecret
                  ? t('Stored securely in the keyring. Enter a new value to replace it.')
                  : t('Optional. Stored encrypted in the system keyring. Leave empty to be asked when connecting.')
            }
          >
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={form.password}
                disabled={!keyringOk}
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

        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center gap-1 self-start text-xs font-medium text-fg-2 hover:text-fg"
        >
          <ChevronRight size={13} className={cn('transition-transform', showAdvanced && 'rotate-90')} /> {t('Advanced')}
        </button>

        {showAdvanced && (
          <div className="flex flex-col gap-3 rounded-lg bg-window p-3">
            {!isRdp && <div className="grid grid-cols-2 gap-3">
              <Field label={t('Start directory')} hint={t('Opened after login')}>
                <Input value={form.startDir} placeholder="~/projects" onChange={(e) => set('startDir', e.target.value)} />
              </Field>
              <Field label={t('Keepalive (seconds)')} error={errors.keepalive} hint={t('0 = disabled')}>
                <Input value={form.keepaliveSec} inputMode="numeric" onChange={(e) => set('keepaliveSec', e.target.value.replace(/\D/g, ''))} />
              </Field>
            </div>}
            {!isRdp && <Field label={t('Start command')} hint={t('Runs after login, for example “tmux attach || tmux”')}>
              <Input value={form.startCommand} onChange={(e) => set('startCommand', e.target.value)} />
            </Field>}
            <Field label={t('Notes')}>
              <textarea
                value={form.notes}
                onChange={(e) => set('notes', e.target.value)}
                rows={2}
                className="w-full resize-none rounded-md border border-line-strong bg-input px-2 py-1 text-[13px] focus:border-accent focus:shadow-[var(--focus-ring)]"
              />
            </Field>
          </div>
        )}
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
