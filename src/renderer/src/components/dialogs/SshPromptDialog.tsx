import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react'
import { useState } from 'react'
import { isLoginPrompt } from '@shared/loginPrompts'
import type { PromptEvent, PromptResponse } from '@shared/types'
import { useDialogs } from '@/stores/dialogs'
import { Button, Checkbox, Input, Modal } from '../ui'
import { t } from '@shared/i18n'

/** Questions of a connection that are not part of its login (logins: see LoginPrompt) */
export function SshPromptDialog() {
  const prompt = useDialogs((s) => s.sshPrompts.find((p) => !isLoginPrompt(p)))
  if (!prompt) return null
  return <PromptView key={prompt.requestId} prompt={prompt} />
}

function PromptView({ prompt }: { prompt: PromptEvent }) {
  const answer = (r: PromptResponse): void => useDialogs.getState().answerSshPrompt(prompt.requestId, r)
  const cancel = (): void => answer({ ok: false })
  const req = prompt.request

  const [value, setValue] = useState('')
  const [save, setSave] = useState(false)

  if (req.kind === 'hostKey') {
    const changed = !!req.previousFingerprint
    // RDP: TLS-Zertifikat statt SSH-Host-Schlüssel
    const isCert = req.keyType.startsWith(t('TLS certificate'))
    if (req.approved) {
      return (
        <Modal
          open
          onClose={cancel}
          width={500}
          icon={<ShieldAlert size={28} className="text-danger" />}
          title={isCert ? t('Certificate not approved') : t('Host key not approved')}
          description={t('The server {host}:{port} presented a key that your administrator has not approved. The connection was refused. Contact your administrator.', { host: req.host, port: req.port })}
          footer={
            <Button variant="primary" onClick={cancel} autoFocus data-testid="hostkey-refused-close">
              {t('Close')}
            </Button>
          }
        >
          <div className="flex flex-col gap-2 rounded-lg bg-window p-3 font-mono text-xs" data-testid="hostkey-refused">
            <div>
              <div className="mb-0.5 font-sans text-[11px] text-fg-3">{t('Presented fingerprint')}</div>
              <span className="break-all select-text">{req.fingerprint}</span>
            </div>
            <div>
              <div className="mb-0.5 font-sans text-[11px] text-fg-3">{t('Approved fingerprints')}</div>
              {req.approved.map((fp) => (
                <div key={fp} className="break-all select-text">
                  {fp}
                </div>
              ))}
            </div>
          </div>
        </Modal>
      )
    }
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

  if (req.kind === 'localCommand') {
    return (
      <Modal
        open
        onClose={cancel}
        width={500}
        icon={<ShieldAlert size={28} className={req.changed ? 'text-danger' : 'text-accent'} />}
        title={req.changed ? t('The command has changed') : t('Run command on this computer?')}
        description={
          req.changed
            ? t('The command of this session changed since you last allowed it. It runs on this computer with your rights. Run it only if you have verified the change.')
            : req.shared
              ? t('This session comes from a shared session file, which other people can change. Its command runs on this computer with your rights. Run it only if you trust it.')
              : t('This session was imported. Its command runs on this computer with your rights. Run it only if you trust it.')
        }
        footer={
          <>
            <Button variant="ghost" onClick={cancel} data-testid="local-command-cancel">
              {t('Do not run')}
            </Button>
            <Button variant={req.changed ? 'danger' : 'primary'} onClick={() => answer({ ok: true })} data-testid="local-command-run">
              {t('Run')}
            </Button>
          </>
        }
      >
        <div className="max-h-48 overflow-auto rounded-lg bg-window p-3 font-mono text-xs break-all whitespace-pre-wrap select-text" data-testid="local-command-text">
          {req.command}
        </div>
        {req.dir && (
          <p className="mt-2 text-xs break-all text-fg-2">
            {t('Start directory')}: <span className="font-mono select-text">{req.dir}</span>
          </p>
        )}
      </Modal>
    )
  }

  // Logins are shown in their tab
  return null
}
