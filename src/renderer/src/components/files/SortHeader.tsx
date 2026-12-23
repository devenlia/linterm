import { ArrowDown, ArrowUp } from 'lucide-react'
import type { FileSort, FileSortKey } from '@shared/files'
import { cn } from '@/lib/util'

/** Heading of a column in a file list; a click sorts by it */
export function SortHeader({ id, label, sort, onSort, className }: { id: FileSortKey; label: string; sort: FileSort; onSort: (s: FileSort) => void; className?: string }) {
  const active = sort.key === id
  // Sizes and times are usually looked up from the largest or newest one
  const desc = active ? !sort.desc : id === 'size' || id === 'mtime'
  const Arrow = sort.desc ? ArrowDown : ArrowUp
  return (
    <button type="button" className={cn('flex min-w-0 items-center gap-1 hover:text-fg', active && 'text-fg-2', className)} onClick={() => onSort({ key: id, desc })}>
      <span className="truncate">{label}</span>
      {active && <Arrow size={11} className="shrink-0" />}
    </button>
  )
}
