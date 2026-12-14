import { AlertTriangle, Lock, Play, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/util'
import { getAction, useActions } from '@/stores/actions'
import { useDialogs, type RunActionRequest } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { connOfTerm, useTabs } from '@/stores/tabs'
import { Button, Checkbox, Field, Input, Modal } from '../ui'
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
    Object.fromEntries((action?.params ?? []).map((p) => [p.name, p.secret ? '' : p.default]))
  )
  // Secret parameters: which have a saved value (null while loading), which to save
  const [saved, setSaved] = useState<string[] | null>(null)
  const [save, setSave] = useState<string[]>([])
  const [secretError, setSecretError] = useState<string | null>(null)
  // Saved secret parameters for which the user enters a different value this time
  const [override, setOverride] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const hasSecrets = !!action?.params.some((p) => p.secret)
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

  useEffect(() => {
    let alive = true
    void api.actions.savedSecrets(req.actionId).then((names) => {
      if (alive) setSaved(names)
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

  const secretMissing = action.params.some((p) => p.secret && !values[p.name] && !saved?.includes(p.name))
  const ready = !!check?.ok && targets.length > 0 && (!hasSecrets || saved !== null) && !secretMissing && !busy

  const run = async (viaEnter: boolean): Promise<void> => {
    if (viaEnter && Date.now() - openedAt.current < 400) return
    if (!ready || !getAction(action.id)) return
    // Secret values go to the main process right away and are not kept in the tab
    let token: string | null = null
    if (hasSecrets) {
      const secretValues = Object.fromEntries(action.params.filter((p) => p.secret).map((p) => [p.name, values[p.name] ?? '']))
      setBusy(true)
      setSecretError(null)
      const r = await api.actions.prepareSecrets(action.id, secretValues, save.filter((n) => !!values[n]))
      setBusy(false)
      if (!r.ok) {
        setSecretError(r.error)
        return
      }
      token = r.value
    }
    close()
    const params = Object.fromEntries(action.params.filter((p) => !p.secret).map((p) => [p.name, values[p.name] ?? '']))
    if (req.target.kind === 'sessions') useTabs.getState().runAction(action.id, req.target.sessionIds, params, token)
    else useTabs.getState().runActionOnTerm(req.target.termId, action.id, params, token)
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
          <Button variant="primary" onClick={() => void run(false)} disabled={!ready} data-testid="run-action-submit">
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
          void run(true)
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
        {action.params.map((p, i) => {
          if (!p.secret) {
            return (
              <Field key={p.name} label={p.label || p.name} hint={p.label ? `$${p.name}` : undefined}>
                <Input
                  autoFocus={i === 0}
                  value={values[p.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                  data-testid={`run-param-${p.name}`}
                />
              </Field>
            )
          }
          const isSaved = !!saved?.includes(p.name)
          const hint = (p.label ? `$${p.name} · ` : '') + t('Masked in the output.')
          if (isSaved && !override.includes(p.name)) {
            return (
              <Field key={p.name} label={p.label || p.name} hint={hint} group>
                <div className="flex h-8 items-center gap-2 rounded-md bg-success/10 pr-1 pl-2.5 text-[13px] text-success" data-testid={`run-param-saved-${p.name}`}>
                  <Lock size={13} className="shrink-0" />
                  {t('The saved value is used.')}
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setOverride((o) => [...o, p.name])} data-testid={`run-param-override-${p.name}`}>
                    {t('Enter another value')}
                  </Button>
                </div>
              </Field>
            )
          }
          return (
            <Field key={p.name} label={p.label || p.name} hint={hint}>
              <div className="flex flex-col gap-1.5">
                <Input
                  type="password"
                  autoComplete="off"
                  autoFocus={i === 0 || override.includes(p.name)}
                  value={values[p.name] ?? ''}
                  placeholder={isSaved ? t('Leave empty to use the saved value') : undefined}
                  onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                  data-testid={`run-param-${p.name}`}
                />
                <span data-testid={`run-param-save-${p.name}`}>
                  <Checkbox
                    checked={save.includes(p.name)}
                    onChange={(on) => setSave((s) => (on ? [...s, p.name] : s.filter((n) => n !== p.name)))}
                    label={isSaved ? t('Replace the saved value') : t('Save value for later runs')}
                  />
                </span>
              </div>
            </Field>
          )
        })}
        {secretError && (
          <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger" data-testid="run-action-secret-error">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{secretError}</span>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
