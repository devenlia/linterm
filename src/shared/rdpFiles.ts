import { sanitizeFileNamePart } from './sessionLog'

/** Largest chunk of a file sent from the renderer to the main process when saving */
export const RDP_SAVE_CHUNK_MAX = 1024 * 1024
/** Deepest folder structure saved from the remote clipboard */
export const RDP_SAVE_DEPTH_MAX = 32
/** Longest file or folder name accepted from the remote clipboard (MS-RDPECLIP allows 259) */
export const RDP_NAME_MAX = 260

/**
 * The relative path, as parts, of an entry of a file list copied on the remote computer.
 * `path` is the folder inside the copied collection (`\` separated, untrusted). Every part is
 * made safe for the local file system: no separators, no "." or "..", no reserved names.
 * Null if the entry cannot be saved (no name, nested too deep).
 */
export function remoteFileParts(name: string, path?: string): string[] | null {
  const raw = [...(path ?? '').split(/[\\/]/), name].filter((p) => p !== '' && p !== '.')
  if (raw.length === 0 || raw.length > RDP_SAVE_DEPTH_MAX) return null
  if (!name.trim() || raw.some((p) => p.length > RDP_NAME_MAX)) return null
  return raw.map(sanitizeFileNamePart)
}

/** Number of top-level entries (files and folders) of a copied file list */
export function topLevelCount(files: readonly { path?: string }[]): number {
  return files.filter((f) => !f.path).length
}
