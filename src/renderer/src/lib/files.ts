import type { SyncItem } from '@shared/files'
import { t } from '@shared/i18n'
import type { RemoteEntry, Result, TransferDirection } from '@shared/types'
import type { SudoControl } from '@/components/sftp/sudo'
import { askConflicts, askPermissions, type ConfirmRequest } from '@/stores/dialogs'
import { useTabs } from '@/stores/tabs'
import { toast } from '@/stores/toasts'
import { flushTransfers, useTransfers } from '@/stores/transfers'
import { api } from './util'

/** Operations shared by the file browser next to a terminal and the file tabs. */

/* ------------------------------------------------------------------ */
/* Paths and names on the server                                       */
/* ------------------------------------------------------------------ */

export const parentOf = (p: string): string => {
  if (p === '/' || !p) return '/'
  const trimmed = p.replace(/\/+$/, '')
  const i = trimmed.lastIndexOf('/')
  return i <= 0 ? '/' : trimmed.slice(0, i)
}
export const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

export function remoteCrumbs(path: string): { name: string; path: string }[] {
  const parts = path.split('/').filter(Boolean)
  return [{ name: '/', path: '/' }, ...parts.map((name, i) => ({ name, path: '/' + parts.slice(0, i + 1).join('/') }))]
}

/** Path typed by the user or set in the session: absolute, from the home directory ("~/www") or from `dir` on */
export async function resolveRemotePath(connId: string, dir: string, input: string): Promise<string | null> {
  if (input.startsWith('/')) return input
  if (input !== '~' && !input.startsWith('~/')) return joinPath(dir, input)
  const home = await api.sftp.home(connId)
  if (!home.ok) return null
  return input.length <= 2 ? home.value : joinPath(home.value, input.slice(2))
}

export function validName(v: string): string | null {
  if (!v.trim()) return t('Enter a name.')
  if (v.includes('/')) return t('The name must not contain “/”.')
  if (v === '.' || v === '..') return t('Invalid name.')
  return null
}

export function deleteQuestion(items: readonly RemoteEntry[]): ConfirmRequest {
  return {
    title: items.length === 1 ? t('Delete “{name}”?', { name: items[0]!.name }) : t('Delete {count} items?', { count: items.length }),
    message: items.some((i) => i.isDir)
      ? t('Folders are deleted with all their contents. This action cannot be undone.')
      : t('This action cannot be undone.'),
    confirmLabel: t('Delete'),
    danger: true
  }
}

/* ------------------------------------------------------------------ */
/* Transfers                                                           */
/* ------------------------------------------------------------------ */

type WithSudo = SudoControl['withSudo']

/** Failed transfers since `known` that only lack the permission */
function deniedTransfers(connId: string, known: ReadonlySet<string>): string[] {
  flushTransfers()
  return Object.values(useTransfers.getState().byId)
    .filter((e) => e.connId === connId && !known.has(e.id) && e.status === 'error' && e.message?.includes(t('Permission denied.')))
    .map((e) => e.id)
}

/** Shows the error of a transfer; without the permission, offers sudo and continues the failed transfers */
async function finishTransfer(connId: string, title: string, known: ReadonlySet<string>, sudo: SudoControl, result: Result): Promise<void> {
  if (result.ok) return
  const denied = sudo.active ? [] : deniedTransfers(connId, known)
  if (denied.length > 0 && (await sudo.ask())) {
    for (const id of denied) api.sftp.resumeTransfer(id)
    return
  }
  toast.error(title, result.error)
}

/** Copies items to the other side; asks first what to do with those that already exist there */
export async function copyFiles(req: {
  connId: string
  direction: TransferDirection
  sources: string[]
  targetDir: string
  sudo: SudoControl
  /** Keep the modification time, so that comparing the folders afterwards finds no differences */
  keepTimes?: boolean
}): Promise<void> {
  const { connId, direction, sources, targetDir, sudo, keepTimes } = req
  if (sources.length === 0) return
  const title = direction === 'upload' ? t('Upload failed') : t('Download failed')
  const found = await sudo.withSudo(() => api.sftp.conflicts(connId, direction, sources, targetDir))
  if (!found.ok) {
    toast.error(title, found.error)
    return
  }
  const server = useTabs.getState().conns[connId]?.label ?? ''
  const target = direction === 'upload' ? t('{path} on {name}', { path: targetDir, name: server }) : targetDir
  const decisions = found.value.length > 0 ? await askConflicts(found.value, target) : {}
  if (!decisions) return
  const known = new Set(Object.keys(useTransfers.getState().byId))
  const r =
    direction === 'upload'
      ? await api.sftp.upload(connId, sources, targetDir, { decisions, keepTimes })
      : await api.sftp.download(connId, sources, targetDir, { decisions, keepTimes })
  await finishTransfer(connId, title, known, sudo, r)
}

export async function syncFolders(connId: string, localDir: string, remoteDir: string, items: SyncItem[], sudo: SudoControl): Promise<void> {
  const known = new Set(Object.keys(useTransfers.getState().byId))
  const r = await api.sftp.sync(connId, localDir, remoteDir, items)
  await finishTransfer(connId, t('The folders could not be synchronized'), known, sudo, r)
}

export async function editLocally(connId: string, path: string, withSudo: WithSudo): Promise<void> {
  const r = await withSudo(() => api.sftp.editLocally(connId, path))
  if (!r.ok) toast.error(t('The file could not be opened'), r.error)
}

/** Asks for the new permissions and applies them; true if something was changed */
export async function changePermissions(connId: string, items: readonly RemoteEntry[], withSudo: WithSudo): Promise<boolean> {
  const first = items[0]
  if (!first) return false
  const choice = await askPermissions({
    title: items.length === 1 ? first.name : t('{count} items', { count: items.length }),
    mode: first.mode & 0o7777,
    hasFolder: items.some((i) => i.isDir)
  })
  if (!choice) return false
  const r = await withSudo(() =>
    api.sftp.chmod(
      connId,
      items.map((i) => i.path),
      choice.mode,
      choice.recursive
    )
  )
  if (!r.ok) toast.error(t('The permissions could not be changed'), r.error)
  return true
}

/* Files that are edited in a program on this computer */
api.sftp.onLocalEdit((e) => {
  const name = e.path.split('/').pop() || e.path
  if (e.state === 'uploaded') toast.success(t('“{name}” was saved on the server.', { name }))
  else toast.error(t('“{name}” could not be saved on the server.', { name }), e.message)
})
