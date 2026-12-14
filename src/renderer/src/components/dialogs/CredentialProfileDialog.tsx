import { UserRoundKey } from 'lucide-react'
import { useEffect, useState } from 'react'
import { credentialSecretId, CREDENTIAL_PROFILES_MAX, type CredentialProfile } from '@shared/types'
import { api } from '@/lib/util'
import { useSettings } from '@/stores/settings'
import { toast } from '@/stores/toasts'
import { Button, Field, Input, Modal } from '../ui'
import { t } from '@shared/i18n'

/**
 * Creates or edits a credential profile. The password goes straight to the saved passwords in the
 * main process; the settings only hold name, username and domain.
 */
export function CredentialProfileDialog({
  profile,
  onClose,
  onSaved
}: {
  /** null: new profile */
  profile: CredentialProfile | null
  onClose: () => void
  /** Called with the saved profile and its previous version (null for a new profile) */
  onSaved?: (saved: CredentialProfile, previous: CredentialProfile | null) => void
}) {
  const [name, setName] = useState(profile?.name ?? '')
  const [username, setUsername] = useState(profile?.username ?? '')
  const [domain, setDomain] = useState(profile?.domain ?? '')
  const [password, setPassword] = useState('')
  const [hasPassword, setHasPassword] = useState(false)
  const [clearPassword, setClearPassword] = useState(false)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (profile) void api.secrets.has(credentialSecretId(profile.id)).then((r) => setHasPassword(r.password))
  }, [profile])

  const userError = !username.trim() ? t('Enter a username.') : null
  const savedPassword = hasPassword && !clearPassword

  const save = async (): Promise<void> => {
    setTouched(true)
    if (userError || busy) return
    const { settings, update } = useSettings.getState()
    if (!profile && settings.credentials.length >= CREDENTIAL_PROFILES_MAX) {
      toast.error(t('No more credentials can be added. The limit is {count}.', { count: CREDENTIAL_PROFILES_MAX }))
      return
    }
    setBusy(true)
    const saved: CredentialProfile = {
      id: profile?.id ?? globalThis.crypto.randomUUID(),
      name: name.trim(),
      username: username.trim(),
      domain: domain.trim()
    }
    update({
      credentials: profile ? settings.credentials.map((c) => (c.id === saved.id ? saved : c)) : [...settings.credentials, saved]
    })
    const secretId = credentialSecretId(saved.id)
    if (clearPassword && !password) await api.secrets.remove(secretId, 'password')
    if (password) {
      const r = await api.secrets.set(secretId, 'password', password)
      if (!r.ok) toast.error(t('Password could not be saved'), r.error)
    }
    setBusy(false)
    onClose()
    onSaved?.(saved, profile)
  }

  return (
    <Modal
      open
      onClose={onClose}
      width={460}
      icon={<UserRoundKey size={26} className="text-accent" />}
      title={profile ? t('Edit credentials') : t('Add credentials')}
      description={t('Sessions can use these credentials instead of their own username and password.')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy} data-testid="credential-save">
            {t('Save')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label={t('Name')} hint={t('Shown when selecting credentials. Leave empty to show the username.')}>
          <Input autoFocus value={name} placeholder={t('e.g. Domain administrator')} onChange={(e) => setName(e.target.value)} data-testid="credential-name" />
        </Field>
        <Field label={t('Username')} error={touched ? userError : null}>
          <Input value={username} invalid={touched && !!userError} onChange={(e) => setUsername(e.target.value)} data-testid="credential-username" />
        </Field>
        <Field
          label={t('Domain')}
          hint={t('Used for RDP sessions, e.g. COMPANY. For SSH, include the domain in the username if the host requires it, e.g. alice@company.example.com.')}
        >
          <Input value={domain} onChange={(e) => setDomain(e.target.value)} data-testid="credential-domain" />
        </Field>
        <Field
          label={t('Password')}
          hint={
            savedPassword
              ? t('Saved encrypted with the master password. Enter a new value to replace it.')
              : t('Optional. Saved encrypted with the master password. Leave empty to be asked when connecting.')
          }
        >
          <div className="flex items-center gap-2">
            <Input
              type="password"
              value={password}
              placeholder={savedPassword ? `••••••••  (${t('saved')})` : ''}
              onChange={(e) => setPassword(e.target.value)}
              data-testid="credential-password"
            />
            {savedPassword && (
              <Button variant="ghost" size="sm" onClick={() => (setClearPassword(true), setPassword(''))}>
                {t('Remove')}
              </Button>
            )}
          </div>
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
