import { CheckCircle2, Copy, KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { NewKeyDefaults, NewKeyType, PublicKeyInfo } from '@shared/types'
import { t } from '@shared/i18n'
import { addAgentKey } from '@/lib/sshKeys'
import { api } from '@/lib/util'
import { useBlocked } from '@/stores/policy'
import { toast } from '@/stores/toasts'
import { Button, Checkbox, Field, Input, Modal, Segmented } from '../ui'

export interface GeneratedKey {
  path: string
  /** Set if the passphrase is to be saved */
  passphrase: string | null
}

/** Generates a key pair, adds it to the keys in LinTerm and then shows its public key */
export function GenerateKeyDialog({ onClose, onGenerated }: { onClose: () => void; onGenerated?: (key: GeneratedKey) => void }) {
  const [defaults, setDefaults] = useState<NewKeyDefaults | null>(null)
  const [type, setType] = useState<NewKeyType>('ed25519')
  /** null: the suggestion */
  const [comment, setComment] = useState<string | null>(null)
  const [path, setPath] = useState<string | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [repeat, setRepeat] = useState('')
  const [save, setSave] = useState(true)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ info: PublicKeyInfo; path: string } | null>(null)
  const saveBlocked = useBlocked('savedPasswords')

  useEffect(() => {
    void api.agent.newKeyDefaults().then(setDefaults)
  }, [])

  const commentValue = comment ?? defaults?.comment ?? ''
  const pathValue = path ?? defaults?.paths[type] ?? ''
  const pathError = !pathValue.trim() ? t('Enter a file name.') : null
  const repeatError = passphrase !== repeat ? t('The passphrases do not match.') : null

  const generate = async (): Promise<void> => {
    setTouched(true)
    if (busy || pathError || repeatError) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.agent.generateKey({ type, comment: commentValue.trim(), path: pathValue.trim(), passphrase })
      if (!r.ok) return setError(r.error)
      const info = await api.agent.publicKey(r.value)
      if (!info.ok || !info.value) return setError(info.ok ? t('The public key could not be read') : info.error)
      const key = addAgentKey({ path: r.value, label: commentValue.trim() || (r.value.split(/[\\/]/).pop() ?? r.value), fingerprint: info.value.fingerprint })
      const keep = !!passphrase && save && !saveBlocked
      if (keep) {
        const saved = await api.agent.savePassphrase(key.id, r.value, passphrase)
        if (!saved.ok) toast.error(t('Passphrase could not be saved'), saved.error)
      }
      onGenerated?.({ path: r.value, passphrase: keep ? passphrase : null })
      setCreated({ info: info.value, path: r.value })
    } finally {
      setBusy(false)
    }
  }

  if (created) return <PublicKeyDialog info={created.info} path={created.path} created onClose={onClose} />

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!busy}
      width={460}
      icon={<KeyRound size={26} className="text-accent" />}
      title={t('Generate SSH key')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={() => void generate()} disabled={busy || !defaults} data-testid="keygen-submit">
            {busy ? t('Generating …') : t('Generate')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3.5"
        data-testid="keygen"
        onSubmit={(e) => {
          e.preventDefault()
          void generate()
        }}
      >
        <Field label={t('Type')} group hint={type === 'rsa' ? t('For older servers and devices.') : t('Recommended.')}>
          <Segmented<NewKeyType>
            value={type}
            onChange={setType}
            options={[
              { value: 'ed25519', label: 'Ed25519' },
              { value: 'rsa', label: 'RSA 4096' }
            ]}
          />
        </Field>
        <Field label={t('Comment')}>
          <Input value={commentValue} maxLength={200} onChange={(e) => setComment(e.target.value)} data-testid="keygen-comment" />
        </Field>
        <Field label={t('File')} error={error ?? (touched ? pathError : null)}>
          <div className="flex gap-2">
            <Input
              className="min-w-0 font-mono text-xs"
              value={pathValue}
              title={pathValue}
              invalid={!!error || (touched && !!pathError)}
              onChange={(e) => {
                setPath(e.target.value)
                setError(null)
              }}
              data-testid="keygen-path"
            />
            <Button
              onClick={async () => {
                const p = await api.dialog.pickNewKeyFile(pathValue)
                if (!p) return
                setPath(p)
                setError(null)
              }}
            >
              {t('Browse …')}
            </Button>
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('Passphrase (optional)')}>
            <Input type="password" value={passphrase} maxLength={1024} onChange={(e) => setPassphrase(e.target.value)} data-testid="keygen-passphrase" />
          </Field>
          <Field label={t('Repeat')} error={touched ? repeatError : null}>
            <Input type="password" value={repeat} maxLength={1024} invalid={touched && !!repeatError} onChange={(e) => setRepeat(e.target.value)} data-testid="keygen-repeat" />
          </Field>
        </div>
        {passphrase && !saveBlocked && <Checkbox checked={save} onChange={setSave} label={t('Save passphrase')} />}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/** Shows a public key to copy it, e.g. to authorized_keys on a server */
export function PublicKeyDialog({ info, path, created = false, onClose }: { info: PublicKeyInfo; path: string; created?: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <Modal
      open
      onClose={onClose}
      width={500}
      icon={created ? <CheckCircle2 size={26} className="text-success" /> : <KeyRound size={26} className="text-accent" />}
      title={created ? t('Key generated') : t('Public key')}
      description={t('Add this line to ~/.ssh/authorized_keys on the server.')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Close')}
          </Button>
          <Button
            variant="primary"
            autoFocus
            onClick={() => {
              void api.clipboard.writeText(info.line)
              setCopied(true)
            }}
            data-testid="public-key-copy"
          >
            <Copy size={13} /> {copied ? t('Copied') : t('Copy')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="max-h-48 overflow-y-auto rounded-md border border-line bg-hover p-3 font-mono text-xs leading-relaxed break-all select-text" data-testid="public-key">
          {info.line}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
          <dt className="text-fg-3">{t('Fingerprint')}</dt>
          <dd className="font-mono break-all select-text">{info.fingerprint}</dd>
          <dt className="text-fg-3">{t('File')}</dt>
          <dd className="font-mono break-all select-text">{path}</dd>
        </dl>
      </div>
    </Modal>
  )
}
