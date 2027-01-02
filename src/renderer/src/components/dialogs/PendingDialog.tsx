import { AlertTriangle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { resolvePending, useDialogs, type ConfirmRequest, type TextRequest } from '@/stores/dialogs'
import { usePolicy } from '@/stores/policy'
import { useSettings } from '@/stores/settings'
import { Button, Checkbox, Field, Input, Modal } from '../ui'
import { t } from '@shared/i18n'

/** Allgemeine Bestätigungs- und Texteingabe-Dialoge. */
export function PendingDialog() {
  const pending = useDialogs((s) => s.pending)
  if (!pending) return null

  if (pending.kind === 'confirm') return <ConfirmView req={pending.req} />
  return <TextForm req={pending.req} />
}

function ConfirmView({ req }: { req: ConfirmRequest }) {
  // Tastendrücke direkt nach dem Öffnen ignorieren (z. B. ein noch „laufendes“ Enter),
  // damit nichts versehentlich bestätigt wird.
  const openedAt = useRef(Date.now())
  // Kept together with the question, so that the next one in the queue starts without the check mark
  const [hidden, setHidden] = useState<ConfirmRequest | null>(null)
  const { setting } = req
  const canHide = usePolicy((s) => !!setting && !Object.hasOwn(s.settings, setting))
  const confirm = (e: React.MouseEvent): void => {
    if (e.detail === 0 && Date.now() - openedAt.current < 400) return
    if (setting && canHide && hidden === req) useSettings.getState().update({ [setting]: false })
    resolvePending(true)
  }
  return (
    <Modal
      open
      onClose={() => resolvePending(false)}
      width={400}
      icon={req.danger ? <AlertTriangle size={26} className="text-warning" /> : undefined}
      title={req.title}
      description={req.message}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolvePending(false)} data-testid="confirm-cancel">
            {req.cancelLabel ?? t('Cancel')}
          </Button>
          <Button variant={req.danger ? 'danger' : 'primary'} autoFocus onClick={confirm} data-testid="confirm-ok">
            {req.confirmLabel ?? t('OK')}
          </Button>
        </>
      }
    >
      {canHide && <Checkbox checked={hidden === req} onChange={(on) => setHidden(on ? req : null)} label={t('Do not show again')} />}
    </Modal>
  )

}

function TextForm({ req }: { req: TextRequest }) {
  const [value, setValue] = useState(req.initial ?? '')
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    const dot = req.selectBaseName ? el.value.lastIndexOf('.') : -1
    if (dot > 0) el.setSelectionRange(0, dot)
    else el.select()
  }, [req.selectBaseName])

  const submit = (): void => {
    const err = req.validate?.(value) ?? null
    if (err) {
      setError(err)
      return
    }
    resolvePending(req.password ? value : value.trim())
  }

  return (
    <Modal
      open
      onClose={() => resolvePending(null)}
      width={400}
      title={req.title}
      description={req.message}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolvePending(null)}>
            {req.cancelLabel ?? t('Cancel')}
          </Button>
          <Button variant="primary" onClick={submit} data-testid="text-ok">
            {req.confirmLabel ?? t('OK')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label={req.label ?? ''} error={error}>
          <Input
            ref={ref}
            type={req.password ? 'password' : 'text'}
            value={value}
            invalid={!!error}
            data-testid="text-input"
            onChange={(e) => {
              setValue(e.target.value)
              setError(null)
            }}
          />
        </Field>
      </form>
    </Modal>
  )
}
