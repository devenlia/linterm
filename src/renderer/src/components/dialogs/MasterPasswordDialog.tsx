import { KeyRound, LockKeyhole, ShieldAlert, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { MASTER_PASSWORD_MIN_LENGTH, type MasterPasswordPromptEvent, type MasterPasswordResponse } from '@shared/types'
import { api } from '@/lib/util'
import { toast } from '@/stores/toasts'
import { useVault } from '@/stores/vault'
import { Button, Field, Input, Modal } from '../ui'
import { t } from '@shared/i18n'

/** Master password requests from the main process and the master password dialogs of the settings */
export function MasterPasswordDialog() {
  const prompt = useVault((s) => s.prompts[0])
  const form = useVault((s) => s.form)
  if (prompt) return <PromptView key={prompt.requestId} prompt={prompt} />
  if (form === 'setup') return <SetupView onSubmit={submitSetup} onCancel={closeForm} />
  if (form === 'change') return <ChangeView />
  return null
}

const closeForm = (): void => useVault.getState().openForm(null)

async function submitSetup(password: string): Promise<string | null> {
  const r = await api.vault.setup(password)
  if (!r.ok) return r.error
  toast.success(t('Master password set'))
  closeForm()
  return null
}

function PromptView({ prompt }: { prompt: MasterPasswordPromptEvent }) {
  const answer = (r: MasterPasswordResponse): void => useVault.getState().answer(prompt.requestId, r)
  const cancel = (): void => answer({ action: 'cancel' })
  const req = prompt.request

  if (req.mode === 'setup') {
    return (
      <SetupView
        migrate={req.migrate}
        onCancel={cancel}
        onReset={() => answer({ action: 'reset' })}
        onSubmit={async (password) => {
          answer({ action: 'submit', password })
          return null
        }}
      />
    )
  }
  if (req.mode === 'unlock') return <UnlockView retry={req.retry} atStart={req.atStart} answer={answer} />
  return (
    <Modal
      open
      onClose={cancel}
      icon={<ShieldAlert size={26} className="text-warning" />}
      title={t('Saved passwords are not available')}
      description={t(
        'The saved passwords are additionally protected by the keyring of the operating system, which cannot be accessed. Start LinTerm with the user account in which the passwords were saved, or delete the saved passwords in the settings.'
      )}
      footer={
        <Button variant="primary" onClick={cancel} autoFocus>
          {t('OK')}
        </Button>
      }
    />
  )
}

function UnlockView({ retry, atStart = false, answer }: { retry: boolean; atStart?: boolean; answer: (r: MasterPasswordResponse) => void }) {
  const [value, setValue] = useState('')
  const [forgot, setForgot] = useState(false)
  const cancel = (): void => answer({ action: 'cancel' })

  if (forgot) return <ResetConfirm onCancel={() => setForgot(false)} onConfirm={() => answer({ action: 'reset' })} />

  return (
    <Modal
      open
      onClose={cancel}
      icon={<LockKeyhole size={26} className="text-accent" />}
      title={t('Unlock saved passwords')}
      description={
        retry ? <span className="text-danger">{t('Incorrect master password. Please try again.')}</span> : t('Enter the master password to use the saved passwords.')
      }
      footer={
        <>
          <button type="button" className="mr-auto text-xs text-fg-3 hover:text-fg hover:underline" onClick={() => setForgot(true)} data-testid="master-forgot">
            {t('Forgot master password …')}
          </button>
          <Button variant="ghost" onClick={cancel} data-testid="master-unlock-cancel">
            {atStart ? t('Later') : t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="master-unlock-form" disabled={!value} data-testid="master-unlock">
            {t('Unlock')}
          </Button>
        </>
      }
    >
      <form
        id="master-unlock-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (value) answer({ action: 'submit', password: value })
        }}
      >
        <Input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label={t('Master password')} data-testid="master-password" />
      </form>
    </Modal>
  )
}

function ResetConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal
      open
      onClose={onCancel}
      icon={<Trash2 size={26} className="text-danger" />}
      title={t('Delete saved passwords?')}
      description={t(
        'A forgotten master password cannot be recovered. All saved passwords, passphrases and sudo passwords will be deleted, and you will be asked for them on the next connection. This cannot be undone.'
      )}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} autoFocus>
            {t('Cancel')}
          </Button>
          <Button variant="danger" onClick={onConfirm} data-testid="master-reset-confirm">
            {t('Delete saved passwords')}
          </Button>
        </>
      }
    />
  )
}

function SetupView({
  migrate = 0,
  onSubmit,
  onCancel,
  onReset
}: {
  migrate?: number
  /** Returns an error message or null */
  onSubmit: (password: string) => Promise<string | null>
  onCancel: () => void
  onReset?: () => void
}) {
  const [value, setValue] = useState('')
  const [repeat, setRepeat] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [discard, setDiscard] = useState(false)

  if (discard && onReset) return <ResetConfirm onCancel={() => setDiscard(false)} onConfirm={onReset} />

  const tooShort = value.length < MASTER_PASSWORD_MIN_LENGTH
  const mismatch = repeat !== value
  const valid = !tooShort && !mismatch

  return (
    <Modal
      open
      onClose={onCancel}
      width={480}
      icon={<KeyRound size={26} className="text-accent" />}
      title={t('Set master password')}
      description={
        <>
          {t('Saved passwords are encrypted with a master password. It is requested once after LinTerm starts.')}{' '}
          {t('If you forget the master password, the saved passwords cannot be recovered.')}
          {migrate > 0 && (
            <span className="mt-2 block">
              {t('Passwords that an earlier version saved for {n} sessions or keys will be encrypted with the master password.', { n: migrate })}
            </span>
          )}
        </>
      }
      footer={
        <>
          {migrate > 0 && onReset && (
            <Button variant="ghost" className="mr-auto text-danger" onClick={() => setDiscard(true)} data-testid="master-discard">
              {t('Delete saved passwords …')}
            </Button>
          )}
          <Button variant="ghost" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="master-setup-form" disabled={busy} data-testid="master-setup-submit">
            {t('Set master password')}
          </Button>
        </>
      }
    >
      <form
        id="master-setup-form"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          setTouched(true)
          if (!valid || busy) return
          setBusy(true)
          void onSubmit(value)
            .then(setError)
            .finally(() => setBusy(false))
        }}
      >
        <Field
          label={t('Master password')}
          hint={t('At least {n} characters.', { n: MASTER_PASSWORD_MIN_LENGTH })}
          error={touched && tooShort ? t('The master password must be at least {n} characters long.', { n: MASTER_PASSWORD_MIN_LENGTH }) : null}
        >
          <Input type="password" autoFocus value={value} invalid={touched && tooShort} onChange={(e) => setValue(e.target.value)} data-testid="master-new" />
        </Field>
        <Field label={t('Repeat master password')} error={touched && !tooShort && mismatch ? t('The passwords do not match.') : (error ?? null)}>
          <Input type="password" value={repeat} invalid={touched && !tooShort && mismatch} onChange={(e) => setRepeat(e.target.value)} data-testid="master-repeat" />
        </Field>
      </form>
    </Modal>
  )
}

function ChangeView() {
  const [current, setCurrent] = useState('')
  const [value, setValue] = useState('')
  const [repeat, setRepeat] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tooShort = value.length < MASTER_PASSWORD_MIN_LENGTH
  const mismatch = repeat !== value

  return (
    <Modal
      open
      onClose={closeForm}
      width={480}
      icon={<KeyRound size={26} className="text-accent" />}
      title={t('Change master password')}
      description={t('The saved passwords stay saved and are protected by the new master password.')}
      footer={
        <>
          <Button variant="ghost" onClick={closeForm}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="master-change-form" disabled={busy} data-testid="master-change-submit">
            {t('Change master password')}
          </Button>
        </>
      }
    >
      <form
        id="master-change-form"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          setTouched(true)
          if (!current || tooShort || mismatch || busy) return
          setBusy(true)
          void api.vault
            .change(current, value)
            .then((r) => {
              if (!r.ok) return setError(r.error)
              toast.success(t('Master password changed'))
              closeForm()
            })
            .finally(() => setBusy(false))
        }}
      >
        <Field label={t('Current master password')} error={error}>
          <Input type="password" autoFocus value={current} invalid={!!error} onChange={(e) => setCurrent(e.target.value)} data-testid="master-current" />
        </Field>
        <Field
          label={t('New master password')}
          hint={t('At least {n} characters.', { n: MASTER_PASSWORD_MIN_LENGTH })}
          error={touched && tooShort ? t('The master password must be at least {n} characters long.', { n: MASTER_PASSWORD_MIN_LENGTH }) : null}
        >
          <Input type="password" value={value} invalid={touched && tooShort} onChange={(e) => setValue(e.target.value)} data-testid="master-new" />
        </Field>
        <Field label={t('Repeat new master password')} error={touched && !tooShort && mismatch ? t('The passwords do not match.') : null}>
          <Input type="password" value={repeat} invalid={touched && !tooShort && mismatch} onChange={(e) => setRepeat(e.target.value)} data-testid="master-repeat" />
        </Field>
      </form>
    </Modal>
  )
}
