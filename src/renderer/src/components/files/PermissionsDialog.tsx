import { useState } from 'react'
import { folderMode, modeString, parseMode } from '@shared/files'
import { t } from '@shared/i18n'
import { useDialogs, type PermissionsRequest } from '@/stores/dialogs'
import { Button, Checkbox, Field, Input, Modal } from '../ui'

export function PermissionsDialog() {
  const request = useDialogs((s) => s.permissions)
  return request ? <Permissions request={request} /> : null
}

const octal = (mode: number): string => mode.toString(8).padStart(mode > 0o777 ? 4 : 3, '0')

function Permissions({ request }: { request: PermissionsRequest }) {
  const { title, hasFolder, resolve } = request
  const [text, setText] = useState(octal(request.mode))
  const [recursive, setRecursive] = useState(false)
  const mode = parseMode(text)

  const who = [t('Owner'), t('Group'), t('Others')]
  const what = [t('Read'), t('Write'), hasFolder ? t('Execute / open folder') : t('Execute')]

  return (
    <Modal
      open
      onClose={() => resolve(null)}
      width={440}
      title={t('Permissions')}
      description={title}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolve(null)}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" type="submit" form="permissions-form" disabled={mode === null} data-testid="permissions-apply">
            {t('Apply')}
          </Button>
        </>
      }
    >
      <form
        id="permissions-form"
        className="flex flex-col gap-3.5"
        data-testid="permissions-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (mode !== null) resolve({ mode, recursive })
        }}
      >
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-xs text-fg-3">
              <th />
              {what.map((w) => (
                <th key={w} className="pb-1.5 font-normal">
                  {w}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {who.map((w, row) => (
              <tr key={w}>
                <th className="py-1 text-left font-medium">{w}</th>
                {what.map((x, col) => {
                  const bit = 0o400 >> (row * 3 + col)
                  return (
                    <td key={x} className="text-center">
                      <input
                        type="checkbox"
                        aria-label={`${w}: ${x}`}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                        disabled={mode === null}
                        checked={mode !== null && (mode & bit) !== 0}
                        onChange={() => setText(octal((mode ?? 0) ^ bit))}
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <Field label={t('Octal value')} error={mode === null ? t('Enter three or four digits from 0 to 7, for example 644.') : null}>
          <div className="flex items-center gap-3">
            <div className="w-20 shrink-0">
              <Input className="font-mono" autoFocus value={text} maxLength={4} invalid={mode === null} onChange={(e) => setText(e.target.value)} data-testid="permissions-octal" />
            </div>
            <span className="font-mono whitespace-nowrap text-xs text-fg-2">{mode !== null && modeString(mode)}</span>
          </div>
        </Field>
        {hasFolder && (
          <div className="flex flex-col gap-1">
            <Checkbox checked={recursive} onChange={setRecursive} label={t('Include the contents of folders')} />
            {recursive && mode !== null && folderMode(mode) !== mode && (
              <span className="pl-5.5 text-xs text-fg-3">
                {t('Folders are set to {mode}, so that everyone who may read them can also open them.', { mode: octal(folderMode(mode)) })}
              </span>
            )}
          </div>
        )}
      </form>
    </Modal>
  )
}
