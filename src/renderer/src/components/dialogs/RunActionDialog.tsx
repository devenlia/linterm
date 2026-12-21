import { AlertTriangle, ClipboardCopy, Lock, Play, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/util'
import { rdpFiles } from '@/lib/rdp'
import { offerGeneratedFiles } from '@/lib/rdpFiles'
import { getAction, useActions } from '@/stores/actions'
import { confirmDialog, useDialogs, type RunActionRequest } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { connOfTerm, rdpTermWithFiles, useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { Button, Checkbox, Field, Input, Modal, Segmented } from '../ui'
import { actionPlatform, hasBuiltinRef, isRequired, missingParams, protocolForPlatform } from '@shared/actions'
import { DESKTOP_START_FILE } from '@shared/remoting'
import { formatNumber, t } from '@shared/i18n'

/** PowerShell Remoting needs the Windows PowerShell of this computer */
const canUseRemoting = (): boolean => api.platform === 'win32'

/** Copies a Windows action to the remote desktop in `termId` and tells the user how to run it there */
async function copyToDesktop(termId: string, actionId: string, sessionId: string, params: Record<string, string>): Promise<void> {
  const r = await api.actions.desktopFiles(actionId, sessionId, params)
  if (!r.ok) return void toast.error(t('The action could not be copied to the remote desktop.'), r.error)
  const link = rdpFiles(termId)
  if (!link) return void toast.error(t('The remote desktop is no longer connected.'))
  if (!(await offerGeneratedFiles(link, r.value.folder, r.value.files))) return
  toast.info(
    t('The folder “{folder}” is on the clipboard of the remote computer.', { folder: r.value.folder }),
    t('Paste it on the remote desktop with Ctrl+V, open it and double-click {file}.', { file: DESKTOP_START_FILE })
  )
}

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
  const [mode, setMode] = useState<'remoting' | 'desktop'>('remoting')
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

  const windows = actionPlatform(action) === 'windows'
  const protocol = protocolForPlatform(actionPlatform(action))
  const targetIds = req.target.kind === 'sessions' ? req.target.sessionIds.filter((id) => getSession(id)?.config.protocol === protocol) : []
  const targets: string[] =
    req.target.kind === 'sessions' ? targetIds.map((id) => getSession(id)!.name) : [connOfTerm(req.target.termId)?.label ?? t('Tab')]

  // Windows actions: over PowerShell Remoting (Windows only), or copied to a connected remote desktop
  const effectiveMode = windows ? (canUseRemoting() ? mode : 'desktop') : 'remoting'
  const desktopTerm = windows && targetIds.length === 1 ? rdpTermWithFiles(targetIds[0]!) : null
  const desktopProblem =
    effectiveMode !== 'desktop' || !windows
      ? null
      : targetIds.length > 1
          ? t('The action can be copied to one remote desktop at a time. Select a single session.')
          : targetIds.length === 1 && !desktopTerm
            ? t('Connect to the remote desktop of the session first. Clipboard sharing must be enabled for the session.')
            : null

  const secretMissing = effectiveMode !== 'desktop' && action.params.some((p) => p.secret && isRequired(p) && !values[p.name] && !saved?.includes(p.name))
  const requiredMissing = missingParams(action.params, values).length > 0
  const ready = !!check?.ok && targets.length > 0 && (!hasSecrets || saved !== null) && !secretMissing && !requiredMissing && !desktopProblem && !busy

  const run = async (viaEnter: boolean): Promise<void> => {
    if (viaEnter && Date.now() - openedAt.current < 400) return
    if (!ready || !getAction(action.id)) return
    if (effectiveMode === 'desktop' && desktopTerm) {
      const secretNames = action.params.filter((p) => p.secret).map((p) => t('“{name}”', { name: p.label || p.name }))
      if (
        secretNames.length > 0 &&
        !(await confirmDialog({
          title: t('Copy the action without secret values?'),
          message: t('The values of the secret parameters {names} are not copied, also not saved ones. When the action starts on the remote desktop, its window asks for them with hidden input. The values are not stored on the remote computer, and the output there is not masked.', { names: secretNames.join(', ') }),
          confirmLabel: t('Copy without secret values')
        }))
      )
        return
      close()
      const params = Object.fromEntries(action.params.filter((p) => !p.secret).map((p) => [p.name, values[p.name] ?? '']))
      return copyToDesktop(desktopTerm, action.id, targetIds[0]!, params)
    }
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
            {effectiveMode === 'desktop' && windows ? (
              <>
                <ClipboardCopy size={13} /> {t('Copy to remote desktop')}
              </>
            ) : (
              <>
                <Play size={13} /> {targets.length > 1 ? t('Run on {count} hosts', { count: targets.length }) : t('Run')}
              </>
            )}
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
            <div className="text-fg-3">{windows ? t('No remote desktop session selected.') : t('No SSH session selected.')}</div>
          ) : (
            <div className="max-h-28 overflow-y-auto" data-testid="run-action-targets">
              {targets.join(', ')}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
            {check === null && <span>{t('Checking files …')}</span>}
            {check?.ok && <span>{check.files === 0 ? t('Script only') : check.files === 1 ? t('Script + 1 file ({size})', { size: formatBytes(check.bytes) }) : t('Script + {count} files ({size})', { count: check.files, size: formatBytes(check.bytes) })}</span>}
            {action.sudo && !windows && (
              <span className="inline-flex items-center gap-1">
                <ShieldCheck size={12} /> {t('with sudo')}
              </span>
            )}
          </div>
        </div>
        {windows && (
          <Field
            label={t('Run')}
            hint={
              !canUseRemoting()
                ? t('PowerShell Remoting is only available when LinTerm runs on Windows. The action is copied to the remote desktop, where it can be started by double-clicking.')
                : effectiveMode === 'desktop'
                  ? t('The action is placed on the clipboard of the remote desktop as a folder, to be pasted there and started by double-clicking. The output is shown on the remote desktop.')
                  : t('LinTerm signs in over PowerShell Remoting (port 5985) with the login of the session and shows the output here.')
            }
          >
            {canUseRemoting() && (
              <div data-testid="run-action-mode">
                <Segmented
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'remoting', label: <span className="whitespace-nowrap">{t('Over PowerShell Remoting')}</span> },
                    { value: 'desktop', label: <span className="whitespace-nowrap">{t('Copy to remote desktop')}</span> }
                  ]}
                />
              </div>
            )}
          </Field>
        )}
        {effectiveMode === 'desktop' && windows && hasSecrets && !desktopProblem && (
          <div className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-[13px] text-warning" data-testid="run-action-desktop-secrets">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{t('Secret values are not copied to the remote desktop. The action asks for them there when it starts.')}</span>
          </div>
        )}
        {desktopProblem && (
          <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger" data-testid="run-action-desktop-error">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{desktopProblem}</span>
          </div>
        )}
        {check && !check.ok && (
          <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger" data-testid="run-action-error">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{check.error}</span>
          </div>
        )}
        {action.params.map((p, i) => {
          if (!p.secret) {
            return (
              <Field key={p.name} label={p.label || p.name} hint={[p.label ? `$${p.name}` : '', isRequired(p) ? t('Required.') : '', hasBuiltinRef(values[p.name] ?? '') ? t('Session variables are replaced for each host.') : ''].filter(Boolean).join(' · ') || undefined}>
                <Input
                  autoFocus={i === 0}
                  value={values[p.name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                  data-testid={`run-param-${p.name}`}
                />
              </Field>
            )
          }
          if (effectiveMode === 'desktop' && windows) {
            return (
              <Field key={p.name} label={p.label || p.name} hint={p.label ? `$${p.name}` : undefined} group>
                <div className="flex h-8 items-center gap-2 rounded-md bg-hover px-2.5 text-[13px] text-fg-2" data-testid={`run-param-remote-${p.name}`}>
                  <Lock size={13} className="shrink-0" />
                  {t('Requested on the remote desktop when the action starts.')}
                </div>
              </Field>
            )
          }
          const isSaved = !!saved?.includes(p.name)
          const hint = [p.label ? `$${p.name}` : '', isRequired(p) ? t('Required.') : t('Optional.'), t('Masked in the output.')].filter(Boolean).join(' · ')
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
