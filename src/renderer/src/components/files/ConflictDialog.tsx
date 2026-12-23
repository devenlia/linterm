import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { ConflictDecision, ConflictSide } from '@shared/files'
import { t } from '@shared/i18n'
import { formatBytes, formatDate } from '@/lib/util'
import { useDialogs, type ConflictRequest } from '@/stores/dialogs'
import { Button, Checkbox, Modal } from '../ui'

/** Asks what to do with items that already exist in the target folder */
export function ConflictDialog() {
  const request = useDialogs((s) => s.conflict)
  return request ? <Conflicts request={request} /> : null
}

function Conflicts({ request }: { request: ConflictRequest }) {
  const { conflicts, target, resolve } = request
  const [decisions, setDecisions] = useState<Record<string, ConflictDecision>>({})
  const [forAll, setForAll] = useState(false)
  const open = conflicts.filter((c) => !(c.name in decisions))
  const current = open[0]
  if (!current) return null
  // A folder cannot replace a file, nor the other way round
  const compatible = (c: (typeof conflicts)[number]): boolean => c.source.isDir === c.target.isDir
  const merge = current.source.isDir && current.target.isDir

  const decide = (decision: ConflictDecision): void => {
    const next = { ...decisions }
    for (const c of forAll ? open : [current]) if (decision !== 'overwrite' || compatible(c)) next[c.name] = decision
    if (conflicts.every((c) => c.name in next)) resolve(next)
    else setDecisions(next)
  }

  return (
    <Modal
      open
      onClose={() => resolve(null)}
      width={560}
      icon={<TriangleAlert size={20} className="text-warning" />}
      title={<span className="break-words">{t('“{name}” already exists', { name: current.name })}</span>}
      description={<span className="break-words">{t('Destination folder: {path}', { path: target })}</span>}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => resolve(null)} data-testid="conflict-cancel">
            {t('Cancel')}
          </Button>
          <Button autoFocus onClick={() => decide('skip')} data-testid="conflict-skip">
            {t('Skip')}
          </Button>
          <Button onClick={() => decide('rename')} title={t('Keeps both and adds a number to the new name')} data-testid="conflict-rename">
            {t('Keep both')}
          </Button>
          <Button variant="primary" disabled={!compatible(current)} onClick={() => decide('overwrite')} data-testid="conflict-overwrite">
            {merge ? t('Merge') : t('Overwrite')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="conflict-dialog">
        <div className="grid grid-cols-2 gap-2.5">
          <Side title={current.source.isDir ? t('Folder to copy') : t('New file')} side={current.source} other={current.target} />
          <Side title={current.target.isDir ? t('Existing folder') : t('Existing file')} side={current.target} other={current.source} />
        </div>
        {merge && <div className="text-xs text-fg-3">{t('Merging adds the contents to the existing folder. Files with the same name are overwritten.')}</div>}
        {open.length > 1 && (
          <Checkbox
            checked={forAll}
            onChange={setForAll}
            label={open.length === 2 ? t('Apply to the other conflict') : t('Apply to the {count} other conflicts', { count: open.length - 1 })}
          />
        )}
      </div>
    </Modal>
  )
}

function Side({ title, side, other }: { title: string; side: ConflictSide; other: ConflictSide }) {
  // Servers report times in full seconds
  const newer = !side.isDir && !other.isDir && side.mtime - other.mtime > 1000
  return (
    <div className="rounded-lg border border-line-strong p-3 text-[13px]">
      <div className="mb-1.5 text-xs text-fg-3">{title}</div>
      {!side.isDir && <div className="font-medium">{formatBytes(side.size)}</div>}
      <div className="text-fg-2">
        {formatDate(side.mtime)} {newer && <span className="font-medium text-accent">{t('newer')}</span>}
      </div>
    </div>
  )
}
