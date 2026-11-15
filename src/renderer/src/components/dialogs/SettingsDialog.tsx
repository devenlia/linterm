import { CheckCircle2, KeyRound, Lock, Minus, Plus, RefreshCw, ShieldAlert, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { newId } from '@shared/tree'
import { agentKeySecretId, TERMINAL_THEMES, type AgentKey, type AgentStatus, type Settings, type TerminalThemeName } from '@shared/types'
import type { SecretsInfo } from '@shared/api'
import { allSessions } from '@shared/tree'
import { TERMINAL_THEME_LABEL } from '@/lib/terminalThemes'
import { api, cn } from '@/lib/util'
import { confirmDialog, textDialog, useDialogs, type SettingsTab } from '@/stores/dialogs'
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { toast } from '@/stores/toasts'
import { Button, Input, Modal, Segmented, Select, Switch } from '../ui'

function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1 text-[11px] font-semibold tracking-wide text-fg-3 uppercase">{title}</h3>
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
      title="Einstellungen"
      width={580}
      noInitialFocus
      footer={
        <>
          <span className="mr-auto text-xs text-fg-3">LinTerm {version}</span>
          <Button variant="primary" onClick={() => setOpen(false)}>
            Fertig
          </Button>
        </>
      }
    >
      <Segmented<SettingsTab>
        className="mb-4 flex w-full"
        value={tab}
        onChange={(t) => useDialogs.setState({ settingsTab: t })}
        options={[
          { value: 'general', label: 'Allgemein' },
          { value: 'terminal', label: 'Terminal' },
          { value: 'ssh', label: 'SSH & Schlüssel' }
        ]}
      />
      {tab === 'general' && <GeneralTab />}
      {tab === 'terminal' && <TerminalTab />}
      {tab === 'ssh' && <SshTab />}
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
  const [info, setInfo] = useState<SecretsInfo | null>(null)
  useEffect(() => {
    void api.secrets.info().then(setInfo)
  }, [])

  return (
    <>
      <Section title="Darstellung">
        <Row label="Erscheinungsbild">
          <Segmented
            value={settings.theme}
            onChange={(v) => set('theme', v)}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Hell' },
              { value: 'dark', label: 'Dunkel' }
            ]}
          />
        </Row>
      </Section>
      <Section title="Verhalten">
        <Switch
          label="Statusleiste mit Server-Auslastung"
          description="CPU, Speicher, Festplatte, Last und Netzwerk des aktiven Servers (Linux)"
          checked={settings.showHostStats}
          onChange={(v) => set('showHostStats', v)}
        />
        <Switch
          label="Vor dem Schließen von Tabs fragen"
          description="Nur wenn im Tab noch eine Shell läuft"
          checked={settings.confirmCloseConnected}
          onChange={(v) => set('confirmCloseConnected', v)}
        />
        <Switch
          label="Vor dem Beenden der App fragen"
          description="Nur wenn noch Shells laufen"
          checked={settings.confirmQuit}
          onChange={(v) => set('confirmQuit', v)}
        />
      </Section>
      <Section title="Passwörter">
        <div className="flex items-start gap-2.5 py-1.5">
          {info?.available ? <ShieldCheck size={18} className="mt-0.5 shrink-0 text-success" /> : <ShieldAlert size={18} className="mt-0.5 shrink-0 text-warning" />}
          <div className="text-[13px]">
            {info?.available ? (
              <>
                Passwörter werden verschlüsselt im System-Schlüsselbund gespeichert.
                <div className="text-xs text-fg-3">Backend: {info.backend}</div>
              </>
            ) : (
              <>
                Kein Schlüsselbund gefunden. Passwörter werden nicht gespeichert und bei jeder Verbindung abgefragt.
                <div className="text-xs text-fg-3">Unter Linux z. B. „gnome-keyring“ oder „KWallet“ installieren.</div>
              </>
            )}
          </div>
        </div>
      </Section>
    </>
  )
}

/* ------------------------------------------------------------------ */

function TerminalTab() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [fontDraft, setFontDraft] = useState(settings.fontFamily)

  return (
    <>
      <Section title="Darstellung">
        <Row label="Farben">
          <Select value={settings.terminalTheme} onChange={(e) => set('terminalTheme', e.target.value as TerminalThemeName)} className="w-64">
            {TERMINAL_THEMES.map((t) => (
              <option key={t} value={t}>
                {TERMINAL_THEME_LABEL[t]}
              </option>
            ))}
          </Select>
        </Row>
        <Row label="Schriftart">
          <Input
            className="w-64"
            value={fontDraft}
            onChange={(e) => setFontDraft(e.target.value)}
            onBlur={() => set('fontFamily', fontDraft.trim() || 'JetBrains Mono')}
            onKeyDown={(e) => e.key === 'Enter' && set('fontFamily', fontDraft.trim() || 'JetBrains Mono')}
          />
        </Row>
        <Row label="Schriftgröße">
          <div className="flex items-center gap-1">
            <Button size="sm" aria-label="Kleiner" onClick={() => set('fontSize', Math.max(8, settings.fontSize - 1))}>
              <Minus size={12} />
            </Button>
            <span className="w-12 text-center text-[13px] tabular-nums">{settings.fontSize} pt</span>
            <Button size="sm" aria-label="Größer" onClick={() => set('fontSize', Math.min(32, settings.fontSize + 1))}>
              <Plus size={12} />
            </Button>
          </div>
        </Row>
        <Row label="Cursor">
          <Segmented
            value={settings.cursorStyle}
            onChange={(v) => set('cursorStyle', v)}
            options={[
              { value: 'block', label: 'Block' },
              { value: 'bar', label: 'Strich' },
              { value: 'underline', label: 'Unterstrich' }
            ]}
          />
        </Row>
        <Switch label="Cursor blinkt" checked={settings.cursorBlink} onChange={(v) => set('cursorBlink', v)} />
      </Section>
      <Section title="Verhalten">
        <Switch label="Markierten Text automatisch kopieren" checked={settings.copyOnSelect} onChange={(v) => set('copyOnSelect', v)} />
        <Row label="Tab-Darstellung" hint={settings.tabStyle === 'tabs' ? 'Tabs nebeneinander in jeder Gruppe' : 'Kompaktes Menü oben links in jeder Gruppe'}>
          <Segmented
            value={settings.tabStyle}
            onChange={(v) => set('tabStyle', v)}
            options={[
              { value: 'tabs', label: 'Tabs' },
              { value: 'menu', label: 'Menü' }
            ]}
          />
        </Row>
        <Row label="Rechtsklick" hint={settings.rightClickAction === 'paste' ? 'Wie bei PuTTY und MobaXterm' : 'Kopieren, Einfügen, Suchen, Teilen …'}>
          <Segmented
            value={settings.rightClickAction}
            onChange={(v) => set('rightClickAction', v)}
            options={[
              { value: 'menu', label: 'Kontextmenü' },
              { value: 'paste', label: 'Einfügen' }
            ]}
          />
        </Row>
        <Switch
          label="Mittlere Maustaste fügt ein"
          description={api.platform === 'linux' ? 'Fügt den zuletzt markierten Text ein – wie in jedem Linux-Terminal' : 'Fügt den Inhalt der Zwischenablage ein'}
          checked={settings.middleClickPaste}
          onChange={(v) => set('middleClickPaste', v)}
        />
        <Row label="Zeilen im Verlauf">
          <Select value={String(settings.scrollback)} onChange={(e) => set('scrollback', Number(e.target.value))} className="w-32">
            {[1000, 5000, 10000, 50000, 100000].map((n) => (
              <option key={n} value={n}>
                {n.toLocaleString('de-DE')}
              </option>
            ))}
          </Select>
        </Row>
      </Section>
    </>
  )
}

/* ------------------------------------------------------------------ */

function SshTab() {
  const settings = useSettings((s) => s.settings)
  const set = useSet()
  const [userDraft, setUserDraft] = useState(settings.defaultUsername)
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

  /** Standard-Benutzername übernehmen und anbieten, bestehende Sessions umzustellen. */
  const commitUsername = async (): Promise<void> => {
    const next = userDraft.trim()
    const prev = settings.defaultUsername.trim()
    if (next === prev) return
    set('defaultUsername', next)
    const candidates = [prev, next].filter(Boolean)
    const affected = allSessions(useSessions.getState().tree).filter((s) => candidates.includes(s.config.username.trim()))
    if (affected.length === 0) return
    const names = [...new Set(affected.map((s) => `„${s.config.username.trim()}“`))].join(' bzw. ')
    const ok = await confirmDialog({
      title: `${affected.length} ${affected.length === 1 ? 'Session hat' : 'Sessions haben'} ${names} fest eingetragen`,
      message: `Sollen ${affected.length === 1 ? 'sie' : 'diese'} künftig den Standard-Benutzernamen verwenden? Dann gilt eine spätere Änderung automatisch für alle.`,
      confirmLabel: 'Auf Standard umstellen',
      cancelLabel: 'So lassen'
    })
    if (ok) {
      const n = useSessions.getState().useDefaultUsernameFor(candidates)
      toast.success(`${n} ${n === 1 ? 'Session verwendet' : 'Sessions verwenden'} jetzt den Standard-Benutzernamen`)
    }
  }

  const addKey = async (path: string): Promise<void> => {
    const current = useSettings.getState().settings.agentKeys
    if (current.some((k) => k.path === path)) {
      toast.info('Dieser Schlüssel ist bereits hinterlegt')
      return
    }
    const info = await api.agent.inspectKey(path)
    if (!info.ok) {
      toast.error('Schlüssel kann nicht verwendet werden', info.error)
      return
    }
    const key: AgentKey = { id: newId(), path, label: info.value.comment || path.split(/[\\/]/).pop() || path, fingerprint: info.value.fingerprint }
    if (info.value.encrypted) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const pass = await textDialog({
          title: 'Passphrase für den Schlüssel',
          message: attempt > 0 ? 'Passphrase falsch – bitte erneut versuchen.' : `${path}\nWird sicher im Schlüsselbund gespeichert, damit du sie nicht jedes Mal eingeben musst.`,
          label: 'Passphrase',
          password: true,
          confirmLabel: 'Speichern',
          cancelLabel: 'Später beim Verbinden fragen'
        })
        if (pass === null) break
        const r = await api.agent.savePassphrase(key.id, path, pass)
        if (r.ok) break
        if (r.error !== 'Passphrase falsch.') {
          toast.error('Passphrase konnte nicht gespeichert werden', r.error)
          break
        }
      }
    }
    set('agentKeys', [...useSettings.getState().settings.agentKeys, key])
    toast.success(`Schlüssel „${key.label}“ hinzugefügt`)
  }

  const removeKey = async (key: AgentKey): Promise<void> => {
    const ok = await confirmDialog({
      title: `„${key.label}“ entfernen?`,
      message: 'Die Datei selbst bleibt erhalten. Nur LinTerm verwendet den Schlüssel nicht mehr.',
      confirmLabel: 'Entfernen',
      danger: true
    })
    if (!ok) return
    set('agentKeys', useSettings.getState().settings.agentKeys.filter((k) => k.id !== key.id))
    await api.secrets.remove(agentKeySecretId(key.id))
  }

  const suggestions = localKeys.filter((p) => !settings.agentKeys.some((k) => k.path === p))
  const sourceLabel = status?.source === 'custom' ? 'eigener Pfad' : status?.source === 'env' ? 'aus SSH_AUTH_SOCK' : 'automatisch erkannt'

  return (
    <>
      <Section title="Benutzername">
        <Row label="Standard-Benutzername" hint="Gilt für alle Sessions ohne eigenen Benutzer. Leer = beim Verbinden fragen.">
          <Input
            className="w-56"
            value={userDraft}
            placeholder="Nicht gesetzt"
            data-testid="default-username"
            onChange={(e) => setUserDraft(e.target.value)}
            onBlur={() => void commitUsername()}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              // Enter vollständig abfangen: sonst löst der Rest des Tastendrucks
              // den vorausgewählten Knopf der folgenden Rückfrage aus.
              e.preventDefault()
              e.currentTarget.blur()
            }}
          />
        </Row>
      </Section>

      <Section
        title="SSH-Agent"
        description="Sessions mit der Anmeldung „SSH-Agent“ probieren zuerst den Agent deines Systems und danach die Schlüssel, die du unten in LinTerm hinterlegst."
      >
        <Switch
          label="System-Agent verwenden"
          description="z. B. GNOME-Schlüsselbund, ssh-agent, 1Password, KeePassXC"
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
                  'Suche Agent …'
                ) : !status.socket ? (
                  'Kein Agent gefunden. Hinterlege Schlüssel unten direkt in LinTerm oder gib einen Socket-Pfad an.'
                ) : status.error ? (
                  <>
                    {status.error}
                    <div className="truncate font-mono text-xs text-fg-3">{status.socket}</div>
                  </>
                ) : (
                  <>
                    Agent gefunden ({sourceLabel}) ·{' '}
                    {status.identities.length === 0
                      ? 'enthält keine Schlüssel'
                      : `${status.identities.length} ${status.identities.length === 1 ? 'Schlüssel' : 'Schlüssel'}`}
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
              <Button size="sm" variant="ghost" onClick={() => void refresh()} aria-label="Erneut prüfen">
                <RefreshCw size={12} />
              </Button>
            </div>
            <Row label="Socket-Pfad" hint="Leer lassen = automatisch erkennen">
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

      <Section title="Ausweichen">
        <Switch
          label="Standardschlüssel aus ~/.ssh probieren"
          description="Wie OpenSSH: id_ed25519, id_ecdsa, id_rsa – falls der Agent nicht hilft. Passphrasen werden einmal abgefragt."
          checked={settings.agentTryDefaultKeys}
          onChange={(v) => set('agentTryDefaultKeys', v)}
        />
      </Section>

      <Section
        title="Schlüssel in LinTerm"
        description="Funktioniert auch ohne System-Agent. Passphrasen liegen verschlüsselt im Schlüsselbund."
      >
        {settings.agentKeys.length === 0 && <p className="py-2 text-[13px] text-fg-3">Noch keine Schlüssel hinterlegt.</p>}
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
              aria-label="Entfernen"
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
            <Plus size={12} /> Schlüsseldatei hinzufügen …
          </Button>
        </div>
        {suggestions.length > 0 && (
          <div className="border-t border-line py-2">
            <div className="mb-1 text-xs text-fg-3">In ~/.ssh gefunden:</div>
            {suggestions.map((p) => (
              <div key={p} className="flex items-center gap-2 py-0.5">
                <KeyRound size={13} className="shrink-0 text-fg-3" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{p}</span>
                <button type="button" className={cn('text-xs font-medium text-accent hover:underline')} onClick={() => void addKey(p)}>
                  Hinzufügen
                </button>
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  )
}
