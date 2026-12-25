import { KeyRound, UserRoundCog } from 'lucide-react'
import { useState } from 'react'
import type { AuthMethod } from '@shared/types'
import { provides } from '@/lib/provides'
import { api } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { effectiveUser } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { Button, Field, Input, Modal, Segmented } from '../ui'
import { t } from '@shared/i18n'

/** Einmalig mit anderem Benutzer / anderer Anmeldung verbinden – die Session bleibt unverändert. */
export function ConnectAsDialog() {
  const sessionId = useDialogs((s) => s.connectAs)
  if (!sessionId) return null
  return <ConnectAsForm key={sessionId} sessionId={sessionId} />
}

function ConnectAsForm({ sessionId }: { sessionId: string }) {
  const close = (): void => useDialogs.getState().setConnectAs(null)
  const session = getSession(sessionId)
  const [username, setUsername] = useState(() =>
    session ? effectiveUser(session.config.username, session.config.protocol, session.config.credential) : ''
  )
  const methods: { value: AuthMethod; label: string }[] = [
    { value: 'password', label: t('Password') },
    { value: 'key', label: t('SSH key') },
    ...(provides('sshKeys') ? [{ value: 'agent' as const, label: t('SSH agent') }] : [])
  ]
  const [auth, setAuth] = useState<AuthMethod>(() => methods.find((m) => m.value === session?.config.auth)?.value ?? 'password')
  const [keyPath, setKeyPath] = useState(session?.config.keyPath ?? '')
  const [touched, setTouched] = useState(false)

  if (!session) {
    close()
    return null
  }

  const userError = !username.trim() ? t('Enter a username.') : null
  const keyError = auth === 'key' && !keyPath.trim() ? t('Select a key file.') : null

  const connect = (): void => {
    setTouched(true)
    if (userError || keyError) return
    close()
    useTabs.getState().openSession(sessionId, {
      override: { username: username.trim(), auth, ...(auth === 'key' ? { keyPath: keyPath.trim() } : {}) }
    })
  }

  return (
    <Modal
      open
      onClose={close}
      width={460}
      icon={<UserRoundCog size={26} className="text-accent" />}
      title={t('Connect as … – {name}', { name: session.name })}
      description={t('Connect once with a different user or authentication method. The session is not modified and passwords are not saved.')}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={connect} data-testid="connect-as-submit">
            {t('Connect')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault()
          connect()
        }}
      >
        <Field label={t('Username')} error={touched ? userError : null}>
          <Input autoFocus value={username} placeholder={t('e.g. root')} invalid={touched && !!userError} onChange={(e) => setUsername(e.target.value)} data-testid="connect-as-user" />
        </Field>
        <Field label={t('Login')} group>
          <Segmented<AuthMethod>
            value={auth}
            onChange={setAuth}
            options={methods}
          />
        </Field>
        {auth === 'key' && (
          <Field label={t('Private key file')} error={touched ? keyError : null}>
            <div className="flex gap-2">
              <Input value={keyPath} placeholder="~/.ssh/id_ed25519" invalid={touched && !!keyError} onChange={(e) => setKeyPath(e.target.value)} />
              <Button
                onClick={async () => {
                  const p = await api.dialog.pickKeyFile()
                  if (p) setKeyPath(p)
                }}
              >
                <KeyRound size={13} /> {t('Browse …')}
              </Button>
            </div>
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
