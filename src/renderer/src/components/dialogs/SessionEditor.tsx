import { CheckCircle2, ChevronRight, KeyRound, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentStatus } from '@shared/types'
import { findNode, folderPath, newId } from '@shared/tree'
import { RDP_RESOLUTIONS, SESSION_COLORS, type AuthMethod, type Protocol, type RdpResolution, type SessionColor, type SessionConfig } from '@shared/types'
import { api, cn, SESSION_COLOR_HEX, SESSION_COLOR_LABEL } from '@/lib/util'
import { useDialogs, type SessionEditorTarget } from '@/stores/dialogs'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { Button, Field, Input, Modal, Segmented, Select, Switch } from '../ui'

interface FormState {
  protocol: Protocol
  domain: string
  rdpResolution: RdpResolution
  rdpClipboard: boolean
  rdpShareHome: boolean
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
  const defaultUser = useSettings((s) => s.settings.defaultUsername.trim())

  useEffect(() => {
    void api.secrets.info().then((i) => setKeyringOk(i.available))
    if (session) void api.secrets.has(session.id).then(setSaved)
  }, [session])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void => setForm((f) => ({ ...f, [key]: value }))

  const isRdp = form.protocol === 'rdp'
  const port = Number(form.port)
  const keepalive = Number(form.keepaliveSec)
  const errors = {
    host: !form.host.trim() ? 'Bitte einen Host angeben.' : /\s/.test(form.host.trim()) ? 'Der Host darf keine Leerzeichen enthalten.' : null,
    port: !Number.isInteger(port) || port < 1 || port > 65535 ? 'Port muss zwischen 1 und 65535 liegen.' : null,
    keyPath: !isRdp && form.auth === 'key' && !form.keyPath.trim() ? 'Bitte eine Schlüsseldatei wählen.' : null,
    keepalive: !Number.isInteger(keepalive) || keepalive < 0 || keepalive > 3600 ? '0 bis 3600 Sekunden' : null
  }
  const valid = !Object.values(errors).some(Boolean)

  // RDP: immer Passwort
  const secretKind = isRdp || form.auth === 'password' ? 'password' : form.auth === 'key' ? 'passphrase' : null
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
      rdpResolution: form.rdpResolution,
      rdpClipboard: form.rdpClipboard,
      rdpShareHome: form.rdpShareHome,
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
        if (!r.ok) toast.error('Passwort konnte nicht gespeichert werden', r.error)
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
      title={session ? 'Session bearbeiten' : 'Neue Session'}
      description={location ? `In Ordner: ${location}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} className="mr-auto">
            Abbrechen
          </Button>
          <Button onClick={() => void submit(false)} data-testid="session-save">
            Speichern
          </Button>
          <Button variant="primary" onClick={() => void submit(true)} data-testid="session-save-connect">
            Speichern & verbinden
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
        <Field label="Verbindungsart" group>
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
              { value: 'ssh', label: 'SSH (Terminal)' },
              { value: 'rdp', label: 'RDP (Remote Desktop)' }
            ]}
          />
        </Field>
        {isRdp && <RdpClientHint />}

        <div className="grid grid-cols-[1fr_88px] gap-3">
          <Field label="Host" error={touched ? errors.host : null} hint="Tipp: „benutzer@host:port“ wird automatisch aufgeteilt.">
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
          <Field label="Port" error={touched ? errors.port : null}>
            <Input value={form.port} inputMode="numeric" invalid={touched && !!errors.port} data-testid="session-port" onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Benutzername" hint={form.username.trim() ? undefined : defaultUser ? 'Leer = Standard aus den Einstellungen' : undefined}>
            <Input
              value={form.username}
              placeholder={defaultUser ? `Standard (${defaultUser})` : 'Leer = beim Verbinden fragen'}
              data-testid="session-username"
              onChange={(e) => set('username', e.target.value)}
            />
          </Field>
          <Field label="Anzeigename">
            <Input value={form.name} placeholder={form.host || 'Optional'} data-testid="session-name" onChange={(e) => set('name', e.target.value)} />
          </Field>
        </div>

        {isRdp && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Domäne" hint="Optional, z. B. FIRMA">
              <Input value={form.domain} onChange={(e) => set('domain', e.target.value)} data-testid="session-domain" />
            </Field>
            <Field label="Auflösung">
              <Select value={form.rdpResolution} onChange={(e) => set('rdpResolution', e.target.value as RdpResolution)}>
                {RDP_RESOLUTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r === 'dynamic' ? 'An Fenster anpassen' : r === 'fullscreen' ? 'Vollbild' : r.replace('x', ' × ')}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {isRdp && (
          <div className="flex flex-col rounded-lg bg-window px-3 py-1">
            <Switch label="Zwischenablage teilen" checked={form.rdpClipboard} onChange={(v) => set('rdpClipboard', v)} />
            <Switch
              label="Home-Ordner freigeben"
              description="Erscheint auf dem entfernten Rechner als Laufwerk „home“"
              checked={form.rdpShareHome}
              onChange={(v) => set('rdpShareHome', v)}
            />
          </div>
        )}

        {!isRdp && <Field label="Anmeldung" group>
          <Segmented<AuthMethod>
            value={form.auth}
            onChange={(v) => setForm((f) => ({ ...f, auth: v, password: '', clearSecret: false }))}
            options={[
              { value: 'password', label: 'Passwort' },
              { value: 'key', label: 'SSH-Schlüssel' },
              { value: 'agent', label: 'SSH-Agent' }
            ]}
          />
        </Field>}

        {!isRdp && form.auth === 'key' && (
          <Field label="Private Schlüsseldatei" error={touched ? errors.keyPath : null}>
            <div className="flex gap-2">
              <Input value={form.keyPath} placeholder="~/.ssh/id_ed25519" invalid={touched && !!errors.keyPath} onChange={(e) => set('keyPath', e.target.value)} />
              <Button
                onClick={async () => {
                  const p = await api.dialog.pickKeyFile()
                  if (p) set('keyPath', p)
                }}
              >
                <KeyRound size={13} /> Auswählen …
              </Button>
            </div>
          </Field>
        )}

        {!isRdp && form.auth === 'agent' && <AgentHint />}

        {secretKind && (
          <Field
            label={secretKind === 'password' ? 'Passwort' : 'Passphrase des Schlüssels'}
            hint={
              !keyringOk
                ? 'Kein Schlüsselbund verfügbar – wird bei jeder Verbindung abgefragt.'
                : hasSavedSecret
                  ? 'Ist sicher im Schlüsselbund gespeichert. Neues eingeben zum Ersetzen.'
                  : 'Optional. Wird verschlüsselt im System-Schlüsselbund gespeichert. Leer lassen = beim Verbinden fragen.'
            }
          >
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={form.password}
                disabled={!keyringOk}
                placeholder={hasSavedSecret ? '••••••••  (gespeichert)' : secretKind === 'passphrase' ? 'Nur bei verschlüsseltem Schlüssel' : ''}
                data-testid="session-password"
                onChange={(e) => set('password', e.target.value)}
              />
              {hasSavedSecret && (
                <Button variant="ghost" size="sm" onClick={() => setForm((f) => ({ ...f, clearSecret: true, password: '' }))}>
                  Entfernen
                </Button>
              )}
            </div>
          </Field>
        )}

        <Field label="Farbe" group>
          <div className="flex items-center gap-2">
            {SESSION_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={SESSION_COLOR_LABEL[c]}
                title={SESSION_COLOR_LABEL[c]}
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
          <ChevronRight size={13} className={cn('transition-transform', showAdvanced && 'rotate-90')} /> Erweitert
        </button>

        {showAdvanced && (
          <div className="flex flex-col gap-3 rounded-lg bg-window p-3">
            {!isRdp && <div className="grid grid-cols-2 gap-3">
              <Field label="Startverzeichnis" hint="Nach dem Login wechseln">
                <Input value={form.startDir} placeholder="~/projekte" onChange={(e) => set('startDir', e.target.value)} />
              </Field>
              <Field label="Keepalive (Sekunden)" error={errors.keepalive} hint="0 = aus">
                <Input value={form.keepaliveSec} inputMode="numeric" onChange={(e) => set('keepaliveSec', e.target.value.replace(/\D/g, ''))} />
              </Field>
            </div>}
            {!isRdp && <Field label="Startbefehl" hint="Wird nach dem Login ausgeführt, z. B. „tmux attach || tmux“">
              <Input value={form.startCommand} onChange={(e) => set('startCommand', e.target.value)} />
            </Field>}
            <Field label="Notizen">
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
  if (systemOk) parts.push(`System-Agent (${status!.identities.length} Schlüssel)`)
  if (keyCount > 0) parts.push(`${keyCount} ${keyCount === 1 ? 'Schlüssel' : 'Schlüssel'} aus LinTerm`)

  return (
    <div className={cn('flex items-start gap-2 rounded-lg p-2.5 text-xs', nothing ? 'bg-danger/10' : 'bg-window')}>
      {nothing ? <XCircle size={14} className="mt-px shrink-0 text-danger" /> : <CheckCircle2 size={14} className="mt-px shrink-0 text-success" />}
      <span className="flex-1 text-fg-2">
        {nothing ? 'Kein SSH-Agent gefunden und keine Schlüssel in LinTerm hinterlegt.' : `Verwendet: ${parts.join(' + ') || 'wird gesucht …'}`}
      </span>
      <button type="button" className="shrink-0 font-medium text-accent hover:underline" onClick={() => useDialogs.getState().setSettingsOpen(true, 'ssh')}>
        Einrichten …
      </button>
    </div>
  )
}

/** Hinweis, falls kein RDP-Client (FreeRDP) installiert ist. */
function RdpClientHint() {
  const [state, setState] = useState<{ found: boolean; client?: string; hint: string } | null>(null)
  useEffect(() => {
    void api.rdp.check().then(setState)
  }, [])
  if (!state) return null
  return (
    <div className={cn('flex items-start gap-2 rounded-lg p-2.5 text-xs', state.found ? 'bg-window text-fg-2' : 'bg-warning/15 text-fg')} data-testid="rdp-client-hint">
      {state.found ? <CheckCircle2 size={14} className="mt-px shrink-0 text-success" /> : <XCircle size={14} className="mt-px shrink-0 text-warning" />}
      <span>
        {state.found
          ? `RDP öffnet sich in einem eigenen Fenster (${state.client?.split('/').pop()}).`
          : `Kein RDP-Programm gefunden. ${state.hint}`}
      </span>
    </div>
  )
}
