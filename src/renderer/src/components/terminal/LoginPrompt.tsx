import { ArrowRight, KeyRound, ShieldEllipsis, UserRound, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import type { PromptEvent, PromptResponse } from '@shared/types'
import { focusActiveTerminal, focusLoginForm } from '@/lib/focus'
import { anyModalOpen, useDialogs } from '@/stores/dialogs'
import { showNextLogin } from '@/stores/loginPrompts'
import { activeTermId } from '@/stores/tabs'
import { Button, Checkbox } from '../ui'

interface LoginField {
  label: string
  icon: LucideIcon
  hint?: string
  input: InputHTMLAttributes<HTMLInputElement> & { 'data-testid'?: string }
}

/** Login of the connection of a tab: username, password, passphrase, token or the questions of the server */
export function LoginPrompt({ prompt, termId }: { prompt: PromptEvent; termId: string }) {
  const req = prompt.request
  const [value, setValue] = useState('')
  const [token, setToken] = useState('')
  const [save, setSave] = useState(false)
  const [values, setValues] = useState<string[]>(() => (req.kind === 'keyboardInteractive' ? req.prompts.map(() => '') : []))
  const answer = (r: PromptResponse): void => {
    useDialogs.getState().answerSshPrompt(prompt.requestId, r)
    showNextLogin()
  }
  const form = { termId, onCancel: () => answer({ ok: false }) }

  const tokenField: LoginField = {
    label: t('Two-factor token'),
    icon: ShieldEllipsis,
    hint: t('The token is not saved.'),
    input: {
      autoComplete: 'one-time-code',
      className: 'font-mono',
      maxLength: 256,
      value: token,
      onChange: (e) => setToken(e.target.value),
      'data-testid': 'prompt-token'
    }
  }

  switch (req.kind) {
    case 'username':
      return (
        <LoginForm
          {...form}
          title={t('Username for {host}', { host: req.host })}
          message={t('No username is set for this session and no default username is configured.')}
          fields={[{ label: t('Username'), icon: UserRound, input: { value, onChange: (e) => setValue(e.target.value), 'data-testid': 'prompt-username' } }]}
          submit={t('Continue')}
          submitTestId="prompt-username-submit"
          disabled={!value.trim()}
          onSubmit={() => answer({ ok: true, value: value.trim() })}
        />
      )
    case 'token':
      return (
        <LoginForm
          {...form}
          title={t('Two-factor token for {target}', { target: `${req.username ? req.username + '@' : ''}${req.host}` })}
          fields={[tokenField]}
          disabled={!token.trim()}
          onSubmit={() => answer({ ok: true, token })}
        />
      )
    case 'password':
    case 'passphrase': {
      const isPassword = req.kind === 'password'
      const askToken = isPassword && req.token === true
      return (
        <LoginForm
          {...form}
          title={isPassword ? t('Password for {target}', { target: `${req.username ? req.username + '@' : ''}${req.host}` }) : t('Passphrase for key')}
          message={isPassword ? undefined : <span className="font-mono text-xs break-all">{req.keyPath}</span>}
          error={req.retry ? (isPassword ? t('Login failed. Please try again.') : t('Incorrect passphrase. Please try again.')) : undefined}
          fields={[
            {
              label: isPassword ? t('Password') : t('Passphrase for key'),
              icon: KeyRound,
              input: { type: 'password', value, onChange: (e) => setValue(e.target.value), 'data-testid': 'prompt-password' }
            },
            ...(askToken ? [tokenField] : [])
          ]}
          option={req.canSave && <Checkbox checked={save} onChange={setSave} label={isPassword ? t('Save password') : t('Save passphrase')} />}
          disabled={askToken && !token.trim()}
          onSubmit={() => answer({ ok: true, value, save, ...(askToken ? { token } : {}) })}
        />
      )
    }
    case 'keyboardInteractive':
      return (
        <LoginForm
          {...form}
          title={req.name || t('Login to {host}', { host: req.host })}
          message={[req.name, req.instructions].filter(Boolean).join('\n') || undefined}
          fields={req.prompts.map((p, i) => ({
            label: p.prompt.trim().replace(/:$/, ''),
            icon: KeyRound,
            input: {
              type: p.echo ? 'text' : 'password',
              value: values[i] ?? '',
              onChange: (e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))
            }
          }))}
          submit={t('Continue')}
          onSubmit={() => answer({ ok: true, values })}
        />
      )
    default:
      return null
  }
}

/** Longer labels, such as questions of the server, do not fit into the field */
const PLACEHOLDER_MAX = 32

function LoginForm({
  termId,
  title,
  message,
  error,
  fields,
  option,
  submit = t('Connect'),
  submitTestId = 'prompt-submit',
  disabled,
  onSubmit,
  onCancel
}: {
  termId: string
  title: string
  message?: ReactNode
  error?: string
  fields: LoginField[]
  option?: ReactNode
  submit?: string
  submitTestId?: string
  disabled?: boolean
  onSubmit: () => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLFormElement>(null)
  const id = useId()
  const labels = fields.length > 1 || fields.some((f) => f.label.length > PLACEHOLDER_MAX)

  // Only the active tab takes the focus: a login in another tab must not catch what is being typed
  useEffect(() => {
    if (activeTermId() === termId && !anyModalOpen()) focusLoginForm(termId)
  }, [termId])

  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      if (el?.contains(document.activeElement)) focusActiveTerminal()
    }
  }, [])

  const button = (
    <Button variant="primary" type="submit" disabled={disabled} data-testid={submitTestId} className="shrink-0">
      {submit} <ArrowRight size={14} />
    </Button>
  )

  return (
    <form
      ref={ref}
      role="dialog"
      aria-label={title}
      data-login-form={termId}
      data-testid="login-form"
      className="animate-fade flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!disabled) onSubmit()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onCancel()
      }}
    >
      {message && <div className="max-h-32 overflow-auto text-[13px] break-words whitespace-pre-line text-fg-2">{message}</div>}
      {error && (
        <div role="alert" className="text-[13px] text-danger">
          {error}
        </div>
      )}
      {fields.map(({ label, icon: Icon, hint, input }, i) => (
        <div key={i}>
          {labels && (
            <label htmlFor={`${id}-${i}`} className="mb-1 block text-xs break-words text-fg-2">
              {label}
            </label>
          )}
          <div className="flex h-11 items-center gap-2.5 rounded-xl border border-line-strong bg-content pr-1.5 pl-3 transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)]">
            <Icon size={16} className="shrink-0 text-fg-3" />
            <input
              id={`${id}-${i}`}
              spellCheck={false}
              autoComplete="off"
              aria-label={labels ? undefined : label}
              placeholder={labels ? undefined : label}
              {...input}
              className={`h-full min-w-0 flex-1 bg-transparent text-sm shadow-none! outline-none placeholder:text-fg-3 ${input.className ?? ''}`}
            />
            {i === fields.length - 1 && button}
          </div>
          {hint && <div className="mt-1 text-xs text-fg-3">{hint}</div>}
        </div>
      ))}
      {fields.length === 0 && <div>{button}</div>}
      <div className="flex min-h-6 items-center justify-between gap-3 text-fg-2">
        <span>{option}</span>
        <button type="button" onClick={onCancel} className="flex items-center gap-2 rounded text-[13px] text-fg-3 transition-colors hover:text-fg" data-testid="prompt-cancel">
          {t('Cancel')} <kbd className="rounded border border-line-strong px-1.5 py-px font-sans text-[11px]">Esc</kbd>
        </button>
      </div>
    </form>
  )
}
