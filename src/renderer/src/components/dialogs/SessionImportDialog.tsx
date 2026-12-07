import { FileInput, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { prepareImport } from '@shared/sessionTransfer'
import { findNode } from '@shared/tree'
import { api } from '@/lib/util'
import { useDialogs, type SessionImportRequest } from '@/stores/dialogs'
<<<<<<< HEAD
import { useCombinedTree } from '@/stores/shared'
=======
>>>>>>> origin/main
import { useSessions } from '@/stores/sessions'
import { useSettings } from '@/stores/settings'
import { toast } from '@/stores/toasts'
import { Button, Checkbox, Modal } from '../ui'
import { t } from '@shared/i18n'

/** Exports the whole tree (null) or one folder; shows the result as a toast. */
export async function exportSessions(folderId: string | null): Promise<void> {
  try {
    const r = await api.sessions.exportToFile(folderId)
    if (!r) return
    if (r.ok) toast.success(t('Sessions exported'), r.value.path)
    else toast.error(t('Sessions could not be exported'), r.error)
  } catch (err) {
    toast.error(t('Sessions could not be exported'), String(err))
  }
}

/** Lets the user select files to import (or reads ~/.ssh/config) and opens the import dialog for them. */
export async function importSessions(parentId: string | null, source: 'file' | 'sshConfig' = 'file'): Promise<void> {
  try {
    const r = source === 'sshConfig' ? await api.sessions.importSshConfig() : await api.sessions.importFromFile()
    if (!r) return
    if (!r.ok) {
      toast.error(t('Sessions could not be imported'), r.error)
      return
    }
    const { fileNames, tree, unsupported } = r.value
    const folderName =
      source === 'sshConfig' ? t('SSH configuration') : fileNames.length === 1 ? folderNameFor(fileNames[0]!) : t('Imported sessions')
    const label = fileNames.length > 3 ? `${fileNames.slice(0, 3).join(', ')} …` : fileNames.join(', ')
    useDialogs.getState().setSessionImport({ parentId, source: label, folderName, tree, unsupported })
  } catch (err) {
    toast.error(t('Sessions could not be imported'), String(err))
  }
}

export function SessionImportDialog() {
  const req = useDialogs((s) => s.sessionImport)
  if (!req) return null
  return <ImportForm key={req.source} req={req} />
}

/** Name of the folder created for the import: the file name without the export suffix */
function folderNameFor(fileName: string): string {
  return fileName.replace(/(\.linterm-sessions)?\.(json|reg|mxtsessions|rdp|remmina)$/i, '').trim() || t('Imported sessions')
}

function ImportForm({ req }: { req: SessionImportRequest }) {
  const close = (): void => useDialogs.getState().setSessionImport(null)
<<<<<<< HEAD
  const tree = useCombinedTree(useSessions((s) => s.tree))
=======
  const tree = useSessions((s) => s.tree)
>>>>>>> origin/main
  const defaultUsername = useSettings((s) => s.settings.defaultUsername)
  const rdpDefaultUsername = useSettings((s) => s.settings.rdpDefaultUsername)
  const [skipExisting, setSkipExisting] = useState(true)
  const [ownFolder, setOwnFolder] = useState(true)

  const result = useMemo(
    () =>
      prepareImport(req.tree, tree, {
        skipExisting,
        defaultUsernames: { ssh: defaultUsername, rdp: rdpDefaultUsername },
        folderFallbackName: t('New folder')
      }),
    [req.tree, tree, skipExisting, defaultUsername, rdpDefaultUsername]
  )
  const target = req.parentId ? findNode(tree, req.parentId) : undefined
  const targetName = target?.kind === 'folder' ? target.name : null

  const run = (): void => {
    close()
    const nodes = ownFolder
      ? [{ id: globalThis.crypto.randomUUID(), kind: 'folder' as const, name: req.folderName, children: result.nodes }]
      : result.nodes
    useSessions.getState().insertImported(req.parentId, nodes)
  }

  return (
    <Modal
      open
      onClose={close}
      width={480}
      icon={<FileInput size={26} className="text-accent" />}
      title={t('Import sessions')}
      description={t('Source: {source}', { source: req.source })}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={run} disabled={result.sessions === 0 && result.folders === 0} data-testid="import-submit">
            {t('Import')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13px]" data-testid="import-dialog">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-segment px-3 py-2" data-testid="import-summary">
          <dt className="text-fg-3">{t('Destination')}</dt>
          <dd className="truncate">{targetName ?? t('Top level')}</dd>
          <dt className="text-fg-3">{t('Sessions')}</dt>
          <dd data-testid="import-count-sessions">{result.sessions}</dd>
          <dt className="text-fg-3">{t('Folders')}</dt>
          <dd>{result.folders}</dd>
          {req.unsupported > 0 && (
            <>
              <dt className="text-fg-3">{t('Not supported, e.g. Telnet')}</dt>
              <dd data-testid="import-count-unsupported">{req.unsupported}</dd>
            </>
          )}
          {skipExisting && (
            <>
              <dt className="text-fg-3">{t('Skipped, already present')}</dt>
              <dd data-testid="import-count-skipped">{result.skipped}</dd>
            </>
          )}
        </dl>
        <div className="flex flex-col gap-2">
          <Checkbox checked={skipExisting} onChange={setSkipExisting} label={t('Skip sessions that already exist')} />
          <Checkbox checked={ownFolder} onChange={setOwnFolder} label={t('Place the imported sessions in a new folder')} />
        </div>
        <p className="text-xs text-fg-3">
          {t('A session already exists if protocol, host, port and username match.')}{' '}
          {t('Passwords are not part of an export. They are requested when connecting and can be saved again.')}
        </p>
        {result.withStartCommand > 0 && (
          <p className="flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2 text-xs text-fg-2" data-testid="import-start-commands">
            <TriangleAlert size={14} className="mt-px shrink-0 text-warning" />
            {t('Imported sessions with a start command: {count}. These commands run on the host after connecting. Review them before connecting if the file is from another person.', {
              count: result.withStartCommand
            })}
          </p>
        )}
      </div>
    </Modal>
  )
}
