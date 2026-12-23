import {
  Database,
  File,
  FileArchive,
  FileCode,
  FileCog,
  FileImage,
  FileKey,
  FilePlay,
  FileSymlink,
  FileTerminal,
  FileText,
  Folder,
  FolderSymlink,
  ScrollText,
  type LucideIcon
} from 'lucide-react'
import { fileKind, type FileKind } from '@shared/fileKind'

const ICONS: Record<FileKind, LucideIcon> = {
  text: FileText,
  code: FileCode,
  script: FileTerminal,
  config: FileCog,
  log: ScrollText,
  archive: FileArchive,
  image: FileImage,
  media: FilePlay,
  key: FileKey,
  database: Database,
  other: File
}

/** Symbol of a file or folder in a file list */
export function FileIcon({ name, isDir, isLink, size = 16 }: { name: string; isDir: boolean; isLink: boolean; size?: number }) {
  if (isDir) {
    const Icon = isLink ? FolderSymlink : Folder
    return <Icon size={size} strokeWidth={1.75} className="shrink-0 text-accent" data-kind="folder" />
  }
  const kind = isLink ? 'link' : fileKind(name)
  const Icon = kind === 'link' ? FileSymlink : ICONS[kind]
  return <Icon size={size} strokeWidth={1.75} className="shrink-0 text-fg-3" data-kind={kind} />
}
