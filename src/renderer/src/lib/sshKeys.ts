import { newId } from '@shared/tree'
import type { AgentKey, PublicKeyInfo } from '@shared/types'
import { t } from '@shared/i18n'
import { api } from '@/lib/util'
import { textDialog } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { toast } from '@/stores/toasts'

/** Adds a key file to the keys in LinTerm */
export function addAgentKey(key: Omit<AgentKey, 'id'>): AgentKey {
  const added: AgentKey = { id: newId(), ...key }
  const { settings, update } = useSettings.getState()
  update({ agentKeys: [...settings.agentKeys, added] })
  return added
}

/** Reads the public key of a private key file and asks for the passphrase if the file requires it. Null: cancelled or failed. */
export async function loadPublicKey(path: string): Promise<PublicKeyInfo | null> {
  let passphrase: string | undefined
  for (;;) {
    const r = await api.agent.publicKey(path, passphrase)
    if (!r.ok) {
      toast.error(t('The public key could not be read'), r.error)
      return null
    }
    if (r.value) return r.value
    const entered = await textDialog({
      title: t('Passphrase for the key'),
      message: passphrase === undefined ? path : t('Incorrect passphrase. Please try again.'),
      label: t('Passphrase'),
      password: true,
      confirmLabel: t('Continue')
    })
    if (entered === null) return null
    passphrase = entered
  }
}
