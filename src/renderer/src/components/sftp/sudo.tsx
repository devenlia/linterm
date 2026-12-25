import { ShieldAlert, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { t } from '@shared/i18n'
import type { Result } from '@shared/types'
import { provides } from '@/lib/provides'
import { api } from '@/lib/util'
import { isBlocked } from '@/stores/policy'
import { toast } from '@/stores/toasts'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { Button, Checkbox, Field, Input, Modal } from '../ui'

/** Connections whose file operations run with sudo; shared by all views of a connection */
const useSudoMode = create<{ active: ReadonlySet<string> }>(() => ({ active: new Set() }))

function setSudoMode(connId: string, on: boolean): void {
  const active = new Set(useSudoMode.getState().active)
  if (on) active.add(connId)
  else active.delete(connId)
  useSudoMode.setState({ active })
}

export const isSudoActive = (connId: string): boolean => useSudoMode.getState().active.has(connId)

export interface SudoControl {
  active: boolean
  /** Asks for sudo (a saved password is tried first); true once it is on */
  ask: () => Promise<boolean>
  /** Runs `op`; if the permission is missing, offers sudo and runs it again */
  withSudo: <T>(op: () => Promise<Result<T>>) => Promise<Result<T>>
  end: () => Promise<void>
  /** Must be rendered by the view */
  dialogs: ReactNode
}

export const isDenied = (error: string): boolean => error.includes(t('Permission denied.'))

export function useSudo(connId: string): SudoControl {
  const ready = useTabs((s) => s.conns[connId]?.status === 'ready')
  const active = useSudoMode((s) => s.active.has(connId))
  const [asking, setAsking] = useState<{ resolve: (ok: boolean) => void; canSave: boolean } | null>(null)
  const [warning, setWarning] = useState<{ resolve: (ok: boolean) => void } | null>(null)
  /** Several operations can fail at the same time: one question for all */
  const pending = useRef<Promise<boolean> | null>(null)

  useEffect(() => {
    if (ready) void api.sftp.sudoState(connId).then((s) => setSudoMode(connId, s.active))
    else setSudoMode(connId, false)
  }, [connId, ready])

  const askNow = useCallback(async (): Promise<boolean> => {
    if (!provides('sudoMode')) return false
    if (isBlocked('sudoMode')) {
      toast.info(t('Sudo mode was turned off by your administrator.'))
      return false
    }
    const state = await api.sftp.sudoState(connId)
    if (state.active) return true
    // Name the risks first (also when a saved password would turn sudo on without asking)
    if (useSettings.getState().settings.sudoWarning) {
      const accepted = await new Promise<boolean>((resolve) => setWarning({ resolve }))
      setWarning(null)
      if (!accepted) return false
    }
    if (state.saved && (await api.sftp.sudoEnable(connId)).ok) {
      setSudoMode(connId, true)
      return true
    }
    const ok = await new Promise<boolean>((resolve) => setAsking({ resolve, canSave: state.canSave }))
    setAsking(null)
    if (ok) setSudoMode(connId, true)
    return ok
  }, [connId])

  const ask = useCallback((): Promise<boolean> => {
    pending.current ??= askNow().finally(() => (pending.current = null))
    return pending.current
  }, [askNow])

  const withSudo = useCallback(
    async <T,>(op: () => Promise<Result<T>>): Promise<Result<T>> => {
      const r = await op()
      if (r.ok || isSudoActive(connId) || !isDenied(r.error)) return r
      return (await ask()) ? op() : r
    },
    [connId, ask]
  )

  const end = useCallback(async (): Promise<void> => {
    await api.sftp.sudoDisable(connId)
    setSudoMode(connId, false)
  }, [connId])

  const dialogs = (
    <>
      {warning && <SudoWarningDialog onDone={warning.resolve} />}
      {asking && <SudoDialog connId={connId} canSave={asking.canSave} onDone={asking.resolve} />}
    </>
  )
  return { active, ask, withSudo, end, dialogs }
}

/** Shown while sudo mode is on; a click ends it */
export function SudoBadge({ sudo, onEnded }: { sudo: SudoControl; onEnded: () => void }) {
  if (!sudo.active) return null
  return (
    <button
      type="button"
      title={t('End sudo mode')}
      data-testid="sudo-badge"
      onClick={() => void sudo.end().then(onEnded)}
      className="mr-1 inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-warning px-2 text-[10px] font-bold tracking-wide text-black/80 uppercase hover:brightness-110"
    >
      sudo <X size={10} />
    </button>
  )
}

/** Shown in place of a folder that cannot be read without sudo mode */
export function DeniedNotice({ atRoot, onParent, onHome, onSudo: askSudo }: { atRoot: boolean; onParent: () => void; onHome: () => void; onSudo?: () => void }) {
  const onSudo = provides('sudoMode') ? askSudo : undefined
  return (
    <div className="m-2 flex flex-col gap-2 rounded-md bg-danger/10 p-3 text-xs" data-testid="sftp-denied">
      <div className="font-semibold text-danger">{t('Permission denied.')}</div>
      {onSudo && <div className="text-fg-2">{t('This folder can only be opened in sudo mode.')}</div>}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" disabled={atRoot} onClick={onParent}>
          {t('Parent folder')}
        </Button>
        <Button size="sm" onClick={onHome}>
          {t('Home directory')}
        </Button>
        {onSudo && (
          <Button size="sm" data-testid="sftp-denied-sudo" onClick={onSudo}>
            {t('Enable sudo mode …')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Names the risks of sudo mode before it is turned on; can be switched off for good. */
function SudoWarningDialog({ onDone }: { onDone: (ok: boolean) => void }) {
  const [hide, setHide] = useState(false)
  const accept = (): void => {
    if (hide) useSettings.getState().update({ sudoWarning: false })
    onDone(true)
  }

  return (
    <Modal
      open
      onClose={() => onDone(false)}
      width={480}
      icon={<ShieldAlert size={26} className="text-warning" />}
      title={t('Enable sudo mode?')}
      description={t('In sudo mode, the file browser works with administrator rights (root) on this server.')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={accept} data-testid="sudo-warning-accept">
            {t('I understand, continue')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="sudo-warning">
        <ul className="list-disc space-y-1.5 pl-5 text-[13px]">
          <li>{t('All files on the server, including system files, can be read, modified and deleted. There are no safeguards against unintended changes.')}</li>
          <li>{t('Deleting or overwriting critical files (for example in /etc or /boot) can render the server inoperable or prevent further access. These changes cannot be undone.')}</li>
          <li>{t('Uploaded files and new folders are owned by root. Other users and services may not be able to access them until the owner is changed.')}</li>
          <li>{t('LinTerm keeps the sudo password in memory until sudo mode is ended or the connection is closed. It is only stored permanently if you choose to save it, encrypted with the master password.')}</li>
        </ul>
        <Checkbox checked={hide} onChange={setHide} label={t('Do not show this warning again')} />
        <div className="text-xs text-fg-3">{t('The warning can be re-enabled in the settings.')}</div>
      </div>
    </Modal>
  )
}

/** Rückfrage bei „Keine Berechtigung“: mit sudo erneut versuchen. */
function SudoDialog({ connId, canSave, onDone }: { connId: string; canSave: boolean; onDone: (ok: boolean) => void }) {
  const [password, setPassword] = useState('')
  const [save, setSave] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const r = await api.sftp.sudoEnable(connId, password, save)
    setBusy(false)
    if (r.ok) onDone(true)
    else {
      setError(r.error)
      setPassword('')
    }
  }

  return (
    <Modal
      open
      onClose={() => onDone(false)}
      width={420}
      icon={<ShieldAlert size={26} className="text-warning" />}
      title={t('Permission denied')}
      description={t('Try again with sudo? File operations on this connection will then run with administrator rights until sudo mode is ended or the connection is closed.')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="sudo-form" disabled={busy} data-testid="sudo-submit">
            {t('Continue with sudo')}
          </Button>
        </>
      }
    >
      <form
        id="sudo-form"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label={t('sudo password')} error={error}>
          <Input type="password" autoFocus value={password} invalid={!!error} onChange={(e) => setPassword(e.target.value)} data-testid="sudo-password" />
        </Field>
        {canSave && <Checkbox checked={save} onChange={setSave} label={t('Save for this session')} />}
      </form>
    </Modal>
  )
}
