import { KeyRound, UserRoundCog } from 'lucide-react'
import { useState } from 'react'
import type { AuthMethod } from '@shared/types'
import { api } from '@/lib/util'
import { useDialogs } from '@/stores/dialogs'
import { getSession } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { useTabs } from '@/stores/tabs'
import { Button, Field, Input, Modal, Segmented } from '../ui'

/** Einmalig mit anderem Benutzer / anderer Anmeldung verbinden – die Session bleibt unverändert. */
export function ConnectAsDialog() {
  const sessionId = useDialogs((s) => s.connectAs)
  if (!sessionId) return null
  return <ConnectAsForm key={sessionId} sessionId={sessionId} />
}

function ConnectAsForm({ sessionId }: { sessionId: string }) {
  const close = (): void => useDialogs.getState().setConnectAs(null)
  const session = getSession(sessionId)
  const defaultUser = useSettings((s) => s.settings.defaultUsername)
  const [username, setUsername] = useState(session?.config.username || defaultUser || '')
  const [auth, setAuth] = useState<AuthMethod>(session?.config.auth ?? 'password')
  const [keyPath, setKeyPath] = useState(session?.config.keyPath ?? '')
  const [touched, setTouched] = useState(false)

  if (!session) {
    close()
    return null
  }

  const userError = !username.trim() ? 'Bitte einen Benutzernamen angeben.' : null
  const keyError = auth === 'key' && !keyPath.trim() ? 'Bitte eine Schlüsseldatei wählen.' : null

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
      title={`Verbinden als … – ${session.name}`}
      description="Einmalig mit anderem Benutzer oder anderer Anmeldung verbinden. Die Session bleibt unverändert, Passwörter werden dabei nicht gespeichert."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Abbrechen
          </Button>
          <Button variant="primary" onClick={connect} data-testid="connect-as-submit">
            Verbinden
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
        <Field label="Benutzername" error={touched ? userError : null}>
          <Input autoFocus value={username} placeholder="z. B. root" invalid={touched && !!userError} onChange={(e) => setUsername(e.target.value)} data-testid="connect-as-user" />
        </Field>
        <Field label="Anmeldung" group>
          <Segmented<AuthMethod>
            value={auth}
            onChange={setAuth}
            options={[
              { value: 'password', label: 'Passwort' },
              { value: 'key', label: 'SSH-Schlüssel' },
              { value: 'agent', label: 'SSH-Agent' }
            ]}
          />
        </Field>
        {auth === 'key' && (
          <Field label="Private Schlüsseldatei" error={touched ? keyError : null}>
            <div className="flex gap-2">
              <Input value={keyPath} placeholder="~/.ssh/id_ed25519" invalid={touched && !!keyError} onChange={(e) => setKeyPath(e.target.value)} />
              <Button
                onClick={async () => {
                  const p = await api.dialog.pickKeyFile()
                  if (p) setKeyPath(p)
                }}
              >
                <KeyRound size={13} /> Auswählen …
              </Button>
            </div>
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
