import type { ReactNode } from 'react'
import { applyRdpToken } from '@shared/rdpToken'
import type { RdpTokenFormat } from '@shared/types'
import { Input, Segmented } from '../ui'
import { t } from '@shared/i18n'

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <span className="flex flex-col">
        <span className="text-[13px]">{label}</span>
        {hint && <span className="text-xs text-fg-3">{hint}</span>}
      </span>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  )
}

/** Where and how a two-factor token is added to the RDP credentials, with an example. */
export function RdpTokenFormatEditor({
  value,
  onChange,
  exampleUser,
  testId
}: {
  value: RdpTokenFormat
  onChange: (v: RdpTokenFormat) => void
  /** Username shown in the example */
  exampleUser: string
  testId: string
}) {
  const set = <K extends keyof RdpTokenFormat>(key: K, v: RdpTokenFormat[K]): void => onChange({ ...value, [key]: v })
  const example = applyRdpToken({ username: exampleUser || 'alice', password: '••••••••' }, '123456', value)
  return (
    <div data-testid={testId}>
      <Row label={t('Add the token to')}>
        <Segmented
          value={value.target}
          onChange={(v) => set('target', v)}
          options={[
            { value: 'username', label: <span className="whitespace-nowrap">{t('Username')}</span> },
            { value: 'password', label: <span className="whitespace-nowrap">{t('Password')}</span> }
          ]}
        />
      </Row>
      <Row label={t('Position')}>
        <Segmented
          value={value.position}
          onChange={(v) => set('position', v)}
          options={[
            { value: 'end', label: <span className="whitespace-nowrap">{t('At the end')}</span> },
            { value: 'start', label: <span className="whitespace-nowrap">{t('At the start')}</span> }
          ]}
        />
      </Row>
      <Row label={t('Separator')} hint={t('Characters between the token and the username or password, for example a comma. Leave empty to add the token directly.')}>
        <div className="w-24">
          <Input
            className="font-mono"
            maxLength={16}
            value={value.separator}
            aria-label={t('Separator')}
            data-testid={`${testId}-separator`}
            onChange={(e) => set('separator', e.target.value.replace(/\p{Cc}/gu, ''))}
          />
        </div>
      </Row>
      <p className="py-1.5 text-xs text-fg-3" data-testid={`${testId}-example`}>
        {t('Example with the token 123456:')}{' '}
        <span className="font-mono text-fg-2">{value.target === 'username' ? example.username : example.password}</span>
      </p>
    </div>
  )
}
