import * as ContextMenu from '@radix-ui/react-context-menu'
import { ArrowDown, ArrowUp, CaseSensitive, ChevronRight, ClipboardPaste, Columns2, Copy, Eraser, Rows2, Search, SquareTerminal, SquareX, TextSelect, X } from 'lucide-react'
import { ActionSubmenu } from '../ActionSubmenu'
import type { SplitDirection } from '@shared/layout'
import { TabGlow } from './TabGlow'
import { TabHeader } from './TabHeader'
import { NoticeBar } from './TabNotice'
import { SplitTargetItems } from './SplitTargetItems'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { closeTabShortcut } from '@/lib/shortcuts'
import { attach, detach, focusPane, getEntry, terminalActions } from '@/lib/terminals'
import { isDarkTheme, resolveTerminalTheme } from '@/lib/terminalThemes'
import { cn, isMac, shortcutLabel } from '@/lib/util'
import { Kbd, menuContentClass, menuItemClass, menuSeparatorClass } from '../ui'
import { useBroadcast, visibleShells } from '@/stores/broadcast'
import { useDialogs } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { connOfTerm, useTabs, type SplitTarget } from '@/stores/tabs'
import { t } from '@shared/i18n'

export function TerminalPane({ paneId, active, dimmed, glow }: { paneId: string; active: boolean; dimmed: boolean; glow: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const terminalTheme = useSettings((s) => s.settings.terminalTheme)
  const dark = useSettings((s) => s.dark)
  const searchOpen = useDialogs((s) => s.searchPaneId === paneId)
  const broadcast = useBroadcast((s) => s.on && !s.excluded.has(paneId))
  // While input goes to several terminals, those that receive it are marked and none is dimmed
  const receives = useTabs((s) => broadcast && visibleShells(s).includes(paneId))
  const theme = resolveTerminalTheme(terminalTheme, dark)

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    attach(paneId, host)
    return () => detach(paneId, host)
  }, [paneId])

  return (
    <TerminalMenu paneId={paneId}>
      <div
        className="relative flex h-full w-full flex-col overflow-hidden"
        style={{ background: theme.background }}
        data-testid={`pane-${paneId}`}
        data-pane-active={active}
        onMouseDown={() => useTabs.getState().activate(paneId)}
      >
        {/* The bar takes its space from the terminal, so that it covers no output */}
        <div className="relative min-h-0 flex-1">
          <div ref={hostRef} className="absolute inset-0" />
        </div>
        <NoticeBar termId={paneId} dark={isDarkTheme(theme)} />
        {glow && <TabGlow termId={paneId} />}
        <TabHeader termId={paneId} />
        {receives && <div className="pointer-events-none absolute inset-0 z-[5] border-2 border-warning" data-testid="broadcast-frame" />}
        {dimmed && !receives && <div className="pointer-events-none absolute inset-0 bg-black/[0.12]" />}
        {searchOpen && <SearchBar paneId={paneId} />}
      </div>
    </TerminalMenu>
  )
}

function SearchBar({ paneId }: { paneId: string }) {
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const find = (backwards: boolean, q = query): void => {
    const entry = getEntry(paneId)
    if (!entry || !q) {
      setNotFound(false)
      return
    }
    const opts = { caseSensitive, incremental: !backwards }
    const found = backwards ? entry.search.findPrevious(q, opts) : entry.search.findNext(q, opts)
    setNotFound(!found)
  }

  const close = (): void => {
    getEntry(paneId)?.search.clearDecorations()
    getEntry(paneId)?.term.clearSelection()
    useDialogs.getState().setSearchPane(null)
    focusPane(paneId)
  }

  return (
    <div
      className="animate-pop absolute top-2 right-4 z-10 flex items-center gap-1 rounded-lg bg-elevated/95 p-1 shadow-[var(--shadow-pop)] backdrop-blur-xl"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        value={query}
        spellCheck={false}
        placeholder={t('Search in terminal')}
        onChange={(e) => {
          setQuery(e.target.value)
          find(false, e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            find(e.shiftKey)
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
        className={cn(
          'h-6 w-52 rounded-md bg-input px-2 text-[13px] placeholder:text-fg-3',
          notFound && query ? 'text-danger' : ''
        )}
      />
      <button
        type="button"
        title={t('Match case')}
        aria-pressed={caseSensitive}
        onClick={() => setCaseSensitive((v) => !v)}
        className={cn('flex h-6 w-6 items-center justify-center rounded text-fg-2 hover:bg-hover', caseSensitive && 'bg-active text-fg')}
      >
        <CaseSensitive size={15} />
      </button>
      <button type="button" title={t('Previous match (⇧↵)')} onClick={() => find(true)} className="flex h-6 w-6 items-center justify-center rounded text-fg-2 hover:bg-hover">
        <ArrowUp size={14} />
      </button>
      <button type="button" title={t('Next match (↵)')} onClick={() => find(false)} className="flex h-6 w-6 items-center justify-center rounded text-fg-2 hover:bg-hover">
        <ArrowDown size={14} />
      </button>
      <button type="button" title={t('Close (Esc)')} onClick={close} className="flex h-6 w-6 items-center justify-center rounded text-fg-2 hover:bg-hover">
        <X size={14} />
      </button>
    </div>
  )
}

/** Kontextmenü im Terminal (nur wenn „Rechtsklick = Kontextmenü“ eingestellt ist). */
function TerminalMenu({ paneId, children }: { paneId: string; children: ReactNode }) {
  const mode = useSettings((s) => s.settings.rightClickAction)
  const [state, setState] = useState({ hasSelection: false, canPaste: false })
  const isSsh = useTabs((s) => connOfTerm(paneId, s)?.kind === 'ssh')
  const isAction = useTabs((s) => !!s.terms[paneId]?.action)
  const closeKey = closeTabShortcut()
  const copyKey = isMac ? '⌘C' : `${t('Ctrl')}+⇧+C`
  const pasteKey = isMac ? '⌘V' : `${t('Ctrl')}+⇧+V`
  const split = (direction: SplitDirection, target: SplitTarget): void => {
    useTabs.getState().activate(paneId)
    useTabs.getState().split(direction, target)
  }

  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        if (open) setState({ hasSelection: terminalActions.hasSelection(paneId), canPaste: terminalActions.canPaste(paneId) })
      }}
    >
      <ContextMenu.Trigger asChild disabled={mode !== 'menu'}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={menuContentClass}
          data-testid="terminal-menu"
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            focusPane(paneId)
          }}
        >
          <ContextMenu.Item className={menuItemClass} disabled={!state.hasSelection} onSelect={() => terminalActions.copy(paneId)}>
            <Copy size={14} /> {t('Copy')} <Kbd>{copyKey}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} disabled={!state.canPaste} onSelect={() => terminalActions.paste(paneId)} data-testid="terminal-menu-paste">
            <ClipboardPaste size={14} /> {t('Paste')} <Kbd>{pasteKey}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => terminalActions.selectAll(paneId)}>
            <TextSelect size={14} /> {t('Select all')}
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => useDialogs.getState().setSearchPane(paneId)}>
            <Search size={14} /> {t('Find …')} <Kbd>{shortcutLabel('F')}</Kbd>
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => terminalActions.clear(paneId)}>
            <Eraser size={14} /> {t('Clear scrollback')}
          </ContextMenu.Item>
          {isSsh && (
            <>
              <ContextMenu.Separator className={menuSeparatorClass} />
              {isAction && (
                <ContextMenu.Item className={menuItemClass} onSelect={() => useTabs.getState().duplicate(paneId)} data-testid="action-open-shell">
                  <SquareTerminal size={14} /> {t('Open a shell on this host')}
                </ContextMenu.Item>
              )}
              <ActionSubmenu target={{ kind: 'term', termId: paneId }} />
            </>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          {(['horizontal', 'vertical'] as const).map((dir) => (
            <ContextMenu.Sub key={dir}>
              <ContextMenu.SubTrigger className={menuItemClass}>
                {dir === 'horizontal' ? <Columns2 size={14} /> : <Rows2 size={14} />}
                {dir === 'horizontal' ? t('Split right') : t('Split down')}
                <ChevronRight size={13} className="ml-auto" />
              </ContextMenu.SubTrigger>
              <ContextMenu.Portal>
                <ContextMenu.SubContent className={menuContentClass} sideOffset={4}>
                  <SplitTargetItems Item={ContextMenu.Item} direction={dir} split={(t) => split(dir, t)} />
                </ContextMenu.SubContent>
              </ContextMenu.Portal>
            </ContextMenu.Sub>
          ))}
          <ContextMenu.Item className={menuItemClass} onSelect={() => void useTabs.getState().closeTab(paneId)}>
            <SquareX size={14} /> {t('Close tab')} {closeKey && <Kbd>{closeKey}</Kbd>}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
