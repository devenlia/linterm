import { AlertTriangle, Play, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/util'
import { getAction, useActions } from '@/stores/actions'
import { useDialogs, type RunActionRequest } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { connOfTerm, useTabs } from '@/stores/tabs'
import { Button, Field, Input, Modal } from '../ui'
import { formatNumber, t } from '@shared/i18n'

/** Rückfrage vor dem Ausführen: Ziele zeigen, Parameter abfragen, Dateien prüfen. */
export function RunActionDialog() {
  const req = useDialogs((s) => s.runAction)
  if (!req) return null
  return <RunActionForm key={`${req.actionId}:${JSON.stringify(req.target)}`} req={req} />
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} kB`
  return `${formatNumber(n / 1024 / 1024, 1)} MB`
}

function RunActionForm({ req }: { req: RunActionRequest }) {
  const close = (): void => useDialogs.getState().setRunAction(null)
  const action = useActions((s) => s.actions.find((a) => a.id === req.actionId))
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((action?.params ?? []).map((p) => [p.name, p.default]))
  )
  const [check, setCheck] = useState<{ ok: true; files: number; bytes: number } | { ok: false; error: string } | null>(null)
  // Ein noch „laufendes“ Enter (z. B. aus dem Menü) darf nicht sofort ausführen
  const openedAt = useRef(Date.now())

  useEffect(() => {
    let alive = true
    void api.actions.check(req.actionId).then((r) => {
      if (alive) setCheck(r.ok ? { ok: true, ...r.value } : { ok: false, error: r.error })
    })
    return () => {
      alive = false
    }
  }, [req.actionId])

  if (!action) {
    close()
    return null
  }

  const targets: string[] =
    req.target.kind === 'sessions'
      ? req.target.sessionIds.map((id) => getSession(id)).filter((s) => s?.config.protocol === 'ssh').map((s) => s!.name)
      : [connOfTerm(req.target.termId)?.label ?? t('Tab')]

  const run = (viaEnter: boolean): void => {
    if (viaEnter && Date.now() - openedAt.current < 400) return
    if (!check?.ok || targets.length === 0 || !getAction(action.id)) return
    close()
    const params = Object.fromEntries(action.params.map((p) => [p.name, values[p.name] ?? '']))
    if (req.target.kind === 'sessions') useTabs.getState().runAction(action.id, req.target.sessionIds, params)
    else useTabs.getState().runActionOnTerm(req.target.termId, action.id, params)
  }

  return (
    <Modal
      open
      onClose={close}
      width={480}
      icon={<Play size={24} className="text-accent" />}
      title={action.name}
      description={action.description || undefined}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={() => run(false)} disabled={!check?.ok || targets.length === 0} data-testid="run-action-submit">
            <Play size={13} /> {targets.length > 1 ? t('Run on {count} hosts', { count: targets.length }) : t('Run')}
          </Button>
        </>
      }
    >
      <form
        id="run-action-form"
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault()
          run(true)
        }}
      >
        <div className="rounded-lg bg-window px-3 py-2 text-[13px]">
          <div className="mb-1 text-[11px] font-semibold tracking-wide text-fg-3 uppercase">{targets.length === 1 ? t('Host') : t('Hosts')}</div>
          {targets.length === 0 ? (
            <div className="text-fg-3">{t('No SSH session selected.')}</div>
          ) : (
            <div className="max-h-28 overflow-y-auto" data-testid="run-action-targets">
              {targets.join(', ')}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
            {check === null && <span>{t('Checking files …')}</span>}
            {check?.ok && <span>{check.files === 0 ? t('Script only') : check.files === 1 ? t('Script + 1 file ({size})', { size: formatBytes(check.bytes) }) : t('Script + {count} files ({size})', { count: check.files, size: formatBytes(check.bytes) })}</span>}
            {action.sudo && (
              <span className="inline-flex items-center gap-1">
                <ShieldCheck size={12} /> {t('with sudo')}
              </span>
            )}
          </div>
        </div>
        {check && !check.ok && (
          <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger" data-testid="run-action-error">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{check.error}</span>
          </div>
        )}
        {action.params.map((p, i) => (
          <Field key={p.name} label={p.label || p.name} hint={p.label ? `$${p.name}` : undefined}>
            <Input
              autoFocus={i === 0}
              value={values[p.name] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
              data-testid={`run-param-${p.name}`}
            />
          </Field>
        ))}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
