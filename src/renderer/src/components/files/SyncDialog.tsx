import { ArrowLeft, ArrowRight, Loader2, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { replacesNewer, syncAction, type CompareResult, type FileDiff, type SyncAction, type SyncMode } from '@shared/files'
import { t } from '@shared/i18n'
import { api, cn, formatBytes } from '@/lib/util'
import { useDialogs, type SyncRequest } from '@/stores/dialogs'
import { Button, Checkbox, Field, Modal, Segmented } from '../ui'

/** Compares two folders and shows what would be done before anything is copied or deleted */
export function SyncDialog() {
  const request = useDialogs((s) => s.sync)
  return request ? <Sync request={request} /> : null
}

const ROWS_MAX = 500

interface Row {
  diff: FileDiff
  action: SyncAction
}

function reason({ diff, action }: Row): { text: string; warn: boolean } {
  if (action === 'deleteLocal') return { text: t('Only on this computer: move to trash'), warn: true }
  if (action === 'deleteRemote') return { text: t('Only on the server: delete permanently'), warn: true }
  if (replacesNewer(diff, action)) return { text: t('Replaces a newer file'), warn: true }
  return { text: diff.local && diff.remote ? t('Changed') : t('New'), warn: false }
}

function Sync({ request }: { request: SyncRequest }) {
  const { connId, server, localDir, remoteDir, resolve } = request
  const [result, setResult] = useState<CompareResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<SyncMode>('upload')
  const [deleteExtra, setDeleteExtra] = useState(false)
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    let stale = false
    void api.sftp.compare(connId, localDir, remoteDir).then((r) => {
      if (stale) return
      if (r.ok) setResult(r.value)
      else setError(r.error)
    })
    return () => {
      stale = true
    }
  }, [connId, localDir, remoteDir])

  const rows = useMemo(
    () =>
      (result?.diffs ?? []).flatMap((diff): Row[] => {
        const action = syncAction(diff, mode, deleteExtra)
        return action ? [{ diff, action }] : []
      }),
    [result, mode, deleteExtra]
  )
  const chosen = rows.filter((r) => !excluded.has(r.diff.path))
  const count = (...actions: SyncAction[]): number => chosen.filter((r) => actions.includes(r.action)).length
  const deletions = count('deleteLocal', 'deleteRemote')
  // In both directions: same time but different size, so it is not known which file is right
  const unclear = mode === 'both' ? (result?.diffs.length ?? 0) - rows.length : 0
  const summary = [
    count('upload') && t('Upload: {count}', { count: count('upload') }),
    count('download') && t('Download: {count}', { count: count('download') }),
    deletions && t('Delete: {count}', { count: deletions })
  ].filter(Boolean)

  const toggle = (path: string): void => {
    const next = new Set(excluded)
    if (!next.delete(path)) next.add(path)
    setExcluded(next)
  }

  return (
    <Modal
      open
      onClose={() => resolve(null)}
      width={760}
      height={620}
      large
      flush
      title={t('Compare folders')}
      footer={
        <>
          <span className="mr-auto text-xs text-fg-2" data-testid="sync-summary">
            {summary.join(' · ')}
          </span>
          <Button variant="ghost" onClick={() => resolve(null)}>
            {t('Cancel')}
          </Button>
          <Button
            variant={deletions > 0 ? 'danger' : 'primary'}
            disabled={chosen.length === 0}
            onClick={() => resolve(chosen.map((r) => ({ path: r.diff.path, action: r.action })))}
            data-testid="sync-start"
          >
            {deletions > 0 ? t('Synchronize and delete') : t('Synchronize')}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3 px-5 pt-1 pb-4" data-testid="sync-dialog">
        <div className="grid shrink-0 grid-cols-2 gap-3 text-[13px]">
          <Folder label={t('This computer')} path={localDir} />
          <Folder label={server} path={remoteDir} />
        </div>
        <Field label={t('Direction')} group className="shrink-0">
          <Segmented<SyncMode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'upload', label: t('Update the server') },
              { value: 'download', label: t('Update this computer') },
              { value: 'both', label: t('Newer files in both directions') }
            ]}
          />
        </Field>
        {mode !== 'both' && (
          <Checkbox
            checked={deleteExtra}
            onChange={setDeleteExtra}
            label={mode === 'upload' ? t('Delete files on the server that do not exist on this computer') : t('Move files on this computer that do not exist on the server to the trash')}
          />
        )}
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-line bg-window text-[13px]">
          {error ? (
            <div className="p-4 text-danger">{error}</div>
          ) : !result ? (
            <div className="flex h-full items-center justify-center gap-2 text-fg-3">
              <Loader2 size={15} className="animate-spin" /> {t('Comparing folders …')}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex h-full items-center justify-center p-4 text-center text-fg-3">{t('Nothing to synchronize with these options.')}</div>
          ) : (
            rows.slice(0, ROWS_MAX).map((row) => {
              const why = reason(row)
              const { path } = row.diff
              const Icon = row.action === 'upload' ? ArrowRight : row.action === 'download' ? ArrowLeft : Trash2
              return (
                <label key={path} className="grid h-7 grid-cols-[14px_14px_minmax(0,1fr)_auto_70px] items-center gap-2.5 px-3 hover:bg-hover" data-testid={`sync-row-${path}`}>
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={!excluded.has(path)} onChange={() => toggle(path)} />
                  <Icon size={13} className={cn(row.action.startsWith('delete') ? 'text-danger' : 'text-accent')} />
                  <span className="truncate" title={path}>
                    {path}
                  </span>
                  <span className={cn('text-xs', why.warn ? 'text-warning' : 'text-fg-3')}>{why.text}</span>
                  <span className="text-right text-xs text-fg-3 tabular-nums">
                    {formatBytes((row.action === 'upload' || row.action === 'deleteLocal' ? row.diff.local : row.diff.remote)?.size ?? 0)}
                  </span>
                </label>
              )
            })
          )}
          {rows.length > ROWS_MAX && (
            <div className="px-3 py-2 text-xs text-fg-3">{t('{count} more files are not listed here but are included.', { count: rows.length - ROWS_MAX })}</div>
          )}
        </div>
        {result && (
          <div className="shrink-0 text-xs text-fg-3">
            {t('Files are compared by size and time.')} {t('Identical: {count}', { count: result.equal })}
            {result.skipped > 0 && ` · ${t('Skipped (links and names that are not valid here): {count}', { count: result.skipped })}`}
            {unclear > 0 && ` · ${t('Not clear which file is newer: {count}', { count: unclear })}`}
          </div>
        )}
      </div>
    </Modal>
  )
}

function Folder({ label, path }: { label: string; path: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium">{label}</div>
      <div className="truncate font-mono text-xs text-fg-2" title={path}>
        {path}
      </div>
    </div>
  )
}
