import { KeyRound, Lock, ShieldAlert, ShieldCheck, ShieldEllipsis, ShieldQuestion, UserRound } from 'lucide-react'
import { useId, useState, type ComponentProps } from 'react'
import { isLoginPrompt } from '@shared/loginPrompts'
import type { PromptEvent, PromptResponse } from '@shared/types'
import { useDialogs } from '@/stores/dialogs'
import { showNextLogin } from '@/stores/loginPrompts'
import { useTabs } from '@/stores/tabs'
import { LoginCard } from '../terminal/LoginCard'
import { Button, Checkbox, Field, Input, Modal } from '../ui'
import { t } from '@shared/i18n'

/** Questions of a connection that are not part of its login (logins: see LoginForm) */
export function SshPromptDialog() {
  const prompt = useDialogs((s) => s.sshPrompts.find((p) => !isLoginPrompt(p)))
  if (!prompt) return null
  return <PromptView key={prompt.requestId} prompt={prompt} />
}

/** The frame of a login: a card in the tab */
function Frame({ termId, ...props }: Omit<ComponentProps<typeof Modal>, 'open'> & { termId?: string }) {
  return termId ? <LoginCard termId={termId} {...props} /> : <Modal open {...props} />
}

/** `termId`: tab that shows the login; without it the question is a dialog */
export function PromptView({ prompt, termId }: { prompt: PromptEvent; termId?: string }) {
  const answer = (r: PromptResponse): void => {
    useDialogs.getState().answerSshPrompt(prompt.requestId, r)
    if (termId) showNextLogin()
  }
  // Several tabs can show a login at the same time
  const formId = useId()
  // In a tab, the form gets the focus only when the tab is active (see LoginCard)
  const autoFocus = !termId
  const cancel = (): void => answer({ ok: false })
  const tabTitle = useTabs((s) => s.conns[prompt.connId]?.label)
  const req = prompt.request

  const [value, setValue] = useState('')
  const [token, setToken] = useState('')
  const [save, setSave] = useState(false)
  const [values, setValues] = useState<string[]>(() => (req.kind === 'keyboardInteractive' ? req.prompts.map(() => '') : []))

  if (req.kind === 'hostKey') {
    const changed = !!req.previousFingerprint
    // RDP: TLS-Zertifikat statt SSH-Host-Schlüssel
    const isCert = req.keyType.startsWith(t('TLS certificate'))
    return (
      <Modal
        open
        onClose={cancel}
        width={500}
        icon={changed ? <ShieldAlert size={28} className="text-danger" /> : <ShieldQuestion size={28} className="text-accent" />}
        title={
          changed
            ? isCert
              ? t('Warning: The certificate has changed')
              : t('Warning: The host key has changed')
            : isCert
              ? t('Unknown certificate')
              : t('Unknown host')
        }
        description={
          changed
            ? t('The server {host}:{port} presented a different key than before. This may indicate that the connection is being intercepted, or that the server has been reinstalled. Connect only if you have verified the change.', { host: req.host, port: req.port })
            : t('The authenticity of {host} cannot be verified. Compare the fingerprint with a trusted source before connecting.', { host: `${req.host}${req.port !== 22 ? ':' + req.port : ''}` })
        }
        footer={
          <>
            <Button variant={changed ? 'primary' : 'ghost'} onClick={cancel} autoFocus={changed}>
              {t('Cancel')}
            </Button>
            <Button variant={changed ? 'danger' : 'primary'} onClick={() => answer({ ok: true })} autoFocus={!changed} data-testid="hostkey-accept">
              {changed ? t('Connect anyway') : t('Trust and connect')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 rounded-lg bg-window p-3 font-mono text-xs">
          <div>
            <div className="mb-0.5 font-sans text-[11px] text-fg-3">{isCert ? t('Certificate') : t('Key type')}</div>
            {req.keyType}
          </div>
          {changed && (
            <div>
              <div className="mb-0.5 font-sans text-[11px] text-fg-3">{t('Previous fingerprint')}</div>
              <span className="break-all line-through opacity-60">{req.previousFingerprint}</span>
            </div>
          )}
          <div>
            <div className="mb-0.5 font-sans text-[11px] text-fg-3">{changed ? t('New fingerprint') : t('Fingerprint')}</div>
            <span className="break-all select-text">{req.fingerprint}</span>
          </div>
        </div>
      </Modal>
    )
  }

  if (req.kind === 'token') {
    return (
      <Frame
        termId={termId}
        onClose={cancel}
        icon={<ShieldEllipsis size={26} className="text-accent" />}
        title={t('Two-factor token for {target}', { target: `${req.username ? req.username + '@' : ''}${req.host}` })}
        description={tabTitle}
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} disabled={!token.trim()} data-testid="prompt-submit">
              {t('Connect')}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (token.trim()) answer({ ok: true, token })
          }}
        >
          <TokenInput value={token} onChange={setToken} autoFocus={autoFocus} />
        </form>
      </Frame>
    )
  }

  if (req.kind === 'password' || req.kind === 'passphrase') {
    const isPw = req.kind === 'password'
    const askToken = isPw && req.token === true
    return (
      <Frame
        termId={termId}
        onClose={cancel}
        icon={isPw ? <Lock size={26} className="text-accent" /> : <KeyRound size={26} className="text-accent" />}
        title={isPw ? t('Password for {target}', { target: `${req.username ? req.username + '@' : ''}${req.host}` }) : t('Passphrase for key')}
        description={
          req.retry ? (
            <span className="text-danger">{isPw ? t('Login failed. Please try again.') : t('Incorrect passphrase. Please try again.')}</span>
          ) : isPw ? (
            tabTitle
          ) : (
            <span className="font-mono text-xs break-all">{req.keyPath}</span>
          )
        }
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} disabled={askToken && !token.trim()} data-testid="prompt-submit">
              {t('Connect')}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!askToken) answer({ ok: true, value, save })
            else if (token.trim()) answer({ ok: true, value, save, token })
          }}
        >
          {askToken ? (
            <>
              <Field label={t('Password')}>
                <Input type="password" autoFocus={autoFocus} value={value} onChange={(e) => setValue(e.target.value)} data-testid="prompt-password" />
              </Field>
              <TokenInput value={token} onChange={setToken} />
            </>
          ) : (
            <Input type="password" autoFocus={autoFocus} value={value} onChange={(e) => setValue(e.target.value)} data-testid="prompt-password" />
          )}
          {req.canSave && <Checkbox checked={save} onChange={setSave} label={isPw ? t('Save password') : t('Save passphrase')} />}
        </form>
      </Frame>
    )
  }

  if (req.kind === 'sudo') {
    return (
      <Modal
        open
        onClose={cancel}
        icon={<ShieldCheck size={26} className="text-accent" />}
        title={t('sudo password for {target}', { target: `${req.username ? req.username + '@' : ''}${req.host}` })}
        description={
          req.retry ? (
            <span className="text-danger">{t('Incorrect sudo password. Please try again.')}</span>
          ) : (
            t('This action runs with administrator rights.')
          )
        }
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" form="sudo-form" data-testid="prompt-sudo-submit">
              {t('Run')}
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
          {req.canSave && <Checkbox checked={save} onChange={setSave} label={t('Save password')} />}
        </form>
      </Modal>
    )
  }

  if (req.kind === 'username') {
    return (
      <Frame
        termId={termId}
        onClose={cancel}
        icon={<UserRound size={26} className="text-accent" />}
        title={t('Username for {host}', { host: req.host })}
        description={t('No username is set for this session and no default username is configured.')}
        footer={
          <>
            <Button variant="ghost" onClick={cancel}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} disabled={!value.trim()} data-testid="prompt-username-submit">
              {t('Continue')}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault()
            if (value.trim()) answer({ ok: true, value: value.trim() })
          }}
        >
          <Input autoFocus={autoFocus} value={value} placeholder={t('e.g. root')} onChange={(e) => setValue(e.target.value)} data-testid="prompt-username" />
        </form>
      </Frame>
    )
  }

  if (req.kind === 'startCommand') {
    return (
      <Modal
        open
        onClose={cancel}
        width={500}
        icon={<ShieldAlert size={28} className={req.changed ? 'text-danger' : 'text-accent'} />}
        title={req.changed ? t('The start command has changed') : t('Run start command?')}
        description={
          req.changed
            ? t('The start command of this shared session changed since you last allowed it. It runs on {host} with your login. Run it only if you have verified the change.', { host: req.host })
            : t('This session comes from a shared session file, which other people can change. Its start command runs on {host} with your login. Run it only if you trust it.', { host: req.host })
        }
        footer={
          <>
            <Button variant="ghost" onClick={cancel} data-testid="start-command-skip">
              {t('Do not run')}
            </Button>
            <Button variant={req.changed ? 'danger' : 'primary'} onClick={() => answer({ ok: true })} data-testid="start-command-run">
              {t('Run')}
            </Button>
          </>
        }
      >
        <div className="max-h-48 overflow-auto rounded-lg bg-window p-3 font-mono text-xs break-all whitespace-pre-wrap select-text" data-testid="start-command-text">
          {req.command}
        </div>
        <p className="mt-2 text-xs text-fg-3">{t('To run start commands of a shared session file without asking, trust the file under Settings › Shared sessions.')}</p>
      </Modal>
    )
  }

  // keyboard-interactive (z. B. 2FA-Codes)
  return (
    <Frame
      termId={termId}
      onClose={cancel}
      icon={<Lock size={26} className="text-accent" />}
      title={req.name || t('Login to {host}', { host: req.host })}
      description={req.instructions || tabTitle}
      footer={
        <>
          <Button variant="ghost" onClick={cancel}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form={formId}>
            {t('Continue')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          answer({ ok: true, values })
        }}
      >
        {req.prompts.map((p, i) => (
          <Field key={i} label={p.prompt.trim().replace(/:$/, '')}>
            <Input
              autoFocus={autoFocus && i === 0}
              type={p.echo ? 'text' : 'password'}
              value={values[i] ?? ''}
              onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </Field>
        ))}
      </form>
    </Frame>
  )
}

/** One-time token of a two-factor login; it is never saved. */
function TokenInput({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Field label={t('Two-factor token')} hint={t('The token is not saved.')}>
      <Input
        autoFocus={autoFocus}
        autoComplete="one-time-code"
        className="font-mono"
        maxLength={256}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="prompt-token"
      />
    </Field>
  )
}
