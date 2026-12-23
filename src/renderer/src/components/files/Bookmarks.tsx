import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Star, StarOff, X } from 'lucide-react'
import { t } from '@shared/i18n'
import { BOOKMARKS_MAX } from '@shared/workspace'
import { cn } from '@/lib/util'
import { useWorkspace } from '@/stores/workspace'
import { menuContentClass, menuItemClass, menuSeparatorClass, Tip } from '../ui'

const NONE: string[] = []

function saveBookmarks(owner: string, paths: string[]): void {
  const { data, save } = useWorkspace.getState()
  const bookmarks = { ...data.bookmarks, [owner]: paths }
  if (paths.length === 0) delete bookmarks[owner]
  save({ bookmarks })
}

/** Bookmarked folders of a session, or of this computer. */
export function Bookmarks({ owner, path, onOpen, testId }: { owner: string; path: string | null; onOpen: (path: string) => void; testId: string }) {
  const paths = useWorkspace((s) => s.data.bookmarks?.[owner]) ?? NONE
  const marked = path !== null && paths.includes(path)
  const label = t('Bookmarks')

  return (
    <DropdownMenu.Root>
      <Tip label={label}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={label}
            data-testid={`${testId}-bookmarks`}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-active"
          >
            <Star size={15} className={cn(marked && 'fill-current text-accent')} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={cn(menuContentClass, 'max-h-[60vh] max-w-[420px] overflow-y-auto')}>
          {path !== null && (
            <DropdownMenu.Item
              className={menuItemClass}
              disabled={!marked && paths.length >= BOOKMARKS_MAX}
              onSelect={() => saveBookmarks(owner, marked ? paths.filter((p) => p !== path) : [...paths, path])}
              data-testid={`${testId}-bookmark-toggle`}
            >
              {marked ? <StarOff size={14} /> : <Star size={14} />} {marked ? t('Remove bookmark') : t('Bookmark this folder')}
            </DropdownMenu.Item>
          )}
          {paths.length > 0 && <DropdownMenu.Separator className={menuSeparatorClass} />}
          {paths.map((p) => (
            <DropdownMenu.Item key={p} className={cn(menuItemClass, 'pr-1')} onSelect={() => onOpen(p)} data-testid={`${testId}-bookmark-${p}`}>
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={p}>
                {p}
              </span>
              <button
                type="button"
                aria-label={t('Remove bookmark')}
                title={t('Remove bookmark')}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-60 hover:bg-black/15 hover:opacity-100"
                // The menu selects an entry when the button is released
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  saveBookmarks(
                    owner,
                    paths.filter((x) => x !== p)
                  )
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <X size={12} />
              </button>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
