import { KeyRound, Lock, ShieldAlert, ShieldCheck, ShieldQuestion, UserRound } from 'lucide-react'
import { useState } from 'react'
import type { PromptEvent, PromptResponse } from '@shared/types'
import { useDialogs } from '@/stores/dialogs'
import { useTabs } from '@/stores/tabs'
import { Button, Checkbox, Field, Input, Modal } from '../ui'

export function SshPromptDialog() {
  const prompt = useDialogs((s) => s.sshPrompts[0])
  if (!prompt) return null
  return <PromptView key={prompt.requestId} prompt={prompt} />
}

function PromptView({ prompt }: { prompt: PromptEvent }) {
  const answer = (r: PromptResponse): void => useDialogs.getState().answerSshPrompt(prompt.requestId, r)
  const cancel = (): void => answer({ ok: false })
  const tabTitle = useTabs((s) => s.conns[prompt.connId]?.label)
  const req = prompt.request

  const [value, setValue] = useState('')
  const [save, setSave] = useState(false)
  const [values, setValues] = useState<string[]>(() => (req.kind === 'keyboardInteractive' ? req.prompts.map(() => '') : []))

  if (req.kind === 'hostKey') {
    const changed = !!req.previousFingerprint
    // RDP: TLS-Zertifikat statt SSH-Host-Schlüssel
    const isCert = req.keyType.startsWith('TLS-Zertifikat')
    return (
      <Modal
        open
        onClose={cancel}
        width={500}
        icon={changed ? <ShieldAlert size={28} className="text-danger" /> : <ShieldQuestion size={28} className="text-accent" />}
        title={
          changed
            ? isCert
              ? 'Achtung: Das Zertifikat hat sich geändert!'
              : 'Achtung: Der Host-Schlüssel hat sich geändert!'
            : isCert
              ? 'Unbekanntes Zertifikat'
              : 'Unbekannter Host'
        }
        description={
          changed
            ? `Der Server ${req.host}:${req.port} weist sich mit einem anderen Schlüssel aus als bisher. Das kann bedeuten, dass jemand die Verbindung abfängt – oder der Server wurde neu installiert. Verbinde nur, wenn du sicher bist.`
            : `Die Echtheit von ${req.host}${req.port !== 22 ? ':' + req.port : ''} kann nicht bestätigt werden. Prüfe den Fingerprint, wenn du ihn kennst.`
        }
        footer={
          <>
            <Button variant={changed ? 'primary' : 'ghost'} onClick={cancel} autoFocus={changed}>
              Abbrechen
            </Button>
            <Button variant={changed ? 'danger' : 'primary'} onClick={() => answer({ ok: true })} autoFocus={!changed} data-testid="hostkey-accept">
              {changed ? 'Trotzdem verbinden' : 'Vertrauen & verbinden'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 rounded-lg bg-window p-3 font-mono text-xs">
          <div>
            <div className="mb-0.5 font-sans text-[11px] text-fg-3">{isCert ? 'Zertifikat' : 'Schlüsseltyp'}</div>
            {req.keyType}
          </div>
          {changed && (
            <div>
              <div className="mb-0.5 font-sans text-[11px] text-fg-3">Bisheriger Fingerprint</div>
              <span className="break-all line-through opacity-60">{req.previousFingerprint}</span>
            </div>
          )}
          <div>
            <div className="mb-0.5 font-sans text-[11px] text-fg-3">{changed ? 'Neuer Fingerprint' : 'Fingerprint'}</div>
            <span className="break-all select-text">{req.fingerprint}</span>
          </div>
        </div>
      </Modal>
    )
  }

  if (req.kind === 'password' || req.kind === 'passphrase') {
    const isPw = req.kind === 'password'
    return (
      <Modal
        open
        onClose={cancel}
        icon={isPw ? <Lock size={26} className="text-accent" /> : <KeyRound size={26} className="text-accent" />}
        title={isPw ? `Passwort für ${req.username ? req.username + '@' : ''}${req.host}` : 'Passphrase für Schlüssel'}
        description={
          req.retry ? (
            <span className="text-danger">{isPw ? 'Anmeldung fehlgeschlagen. Bitte erneut versuchen.' : 'Passphrase falsch. Bitte erneut versuchen.'}</span>
          ) : isPw ? (
            tabTitle
          ) : (
            <span className="font-mono text-xs break-all">{req.keyPath}</span>
          )
        }
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              Abbrechen
            </Button>
            <Button variant="primary" type="submit" form="prompt-form" data-testid="prompt-submit">
              Verbinden
            </Button>
          </>
        }
      >
        <form
          id="prompt-form"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            answer({ ok: true, value, save })
          }}
        >
          <Input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} data-testid="prompt-password" />
          {req.canSave && <Checkbox checked={save} onChange={setSave} label="Im Schlüsselbund speichern" />}
        </form>
      </Modal>
    )
  }

  if (req.kind === 'sudo') {
    return (
      <Modal
        open
        onClose={cancel}
        icon={<ShieldCheck size={26} className="text-accent" />}
        title={`sudo-Passwort für ${req.username ? req.username + '@' : ''}${req.host}`}
        description={
          req.retry ? (
            <span className="text-danger">sudo-Passwort falsch. Bitte erneut versuchen.</span>
          ) : (
            'Die Aktion soll mit Administratorrechten laufen.'
          )
        }
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              Abbrechen
            </Button>
            <Button variant="primary" type="submit" form="sudo-form" data-testid="prompt-sudo-submit">
              Ausführen
            </Button>
          </>
        }
      >
        <form
          id="sudo-form"
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            answer({ ok: true, value, save })
          }}
        >
          <Input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} data-testid="prompt-sudo-password" />
          {req.canSave && <Checkbox checked={save} onChange={setSave} label="Im Schlüsselbund speichern" />}
        </form>
      </Modal>
    )
  }

  if (req.kind === 'username') {
    return (
      <Modal
        open
        onClose={cancel}
        icon={<UserRound size={26} className="text-accent" />}
        title={`Benutzername für ${req.host}`}
        description="Für diese Session ist kein Benutzer eingetragen und kein Standard-Benutzername gesetzt."
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              Abbrechen
            </Button>
            <Button variant="primary" type="submit" form="user-form" disabled={!value.trim()} data-testid="prompt-username-submit">
              Weiter
            </Button>
          </>
        }
      >
        <form
          id="user-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (value.trim()) answer({ ok: true, value: value.trim() })
          }}
        >
          <Input autoFocus value={value} placeholder="z. B. root" onChange={(e) => setValue(e.target.value)} data-testid="prompt-username" />
        </form>
      </Modal>
    )
  }

  // keyboard-interactive (z. B. 2FA-Codes)
  return (
    <Modal
      open
      onClose={cancel}
      icon={<Lock size={26} className="text-accent" />}
      title={req.name || `Anmeldung bei ${req.host}`}
      description={req.instructions || tabTitle}
      footer={
        <>
          <Button variant="ghost" onClick={cancel}>
            Abbrechen
          </Button>
          <Button variant="primary" type="submit" form="kbd-form">
            Weiter
          </Button>
        </>
      }
    >
      <form
        id="kbd-form"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          answer({ ok: true, values })
        }}
      >
        {req.prompts.map((p, i) => (
          <Field key={i} label={p.prompt.trim().replace(/:$/, '')}>
            <Input
              autoFocus={i === 0}
              type={p.echo ? 'text' : 'password'}
              value={values[i] ?? ''}
              onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </Field>
        ))}
      </form>
    </Modal>
  )
}
