import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { AppWindow, ArrowDown, ArrowUp, Asterisk, Braces, Check, Copy, EyeOff, FilePlus2, FileText, Info, KeyRound, Lock, Maximize2, Minimize2, Pencil, Plus, SlidersHorizontal, SquareTerminal, Trash2, Undo2, X, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  actionPlatform,
  baseName,
  BUILTIN_VARS,
  builtinVarDescription,
  isRequired,
  moveTarget,
  detectsVars,
  scriptLanguage,
  scriptVars,
  syncParams,
  unusedParams,
  validateAction,
  varLines,
  type ActionDef,
  type ActionParam,
  type ActionPlatform,
  type BuiltinVar,
  type ScriptLanguage
} from '@shared/actions'
import { editorEscapeStep } from '@shared/fullscreen'
import { fullScreenShortcut } from '@/lib/fullscreen'
import { api, cn } from '@/lib/util'
import { TEMPLATES, useActions, whenActionsSaved, type ActionTemplate } from '@/stores/actions'
import { confirmDialog, useDialogs } from '@/stores/dialogs'
import { toast } from '@/stores/toasts'
import { closeEditorPopup, ScriptEditor, type EditorVars, type ScriptEditorHandle } from '../ScriptEditor'
import { WindowControls, WindowsControlsSpacer } from '../WindowControls'
import { Button, Field, IconButton, Input, menuContentClass, menuItemClass, Modal, Switch, Tip } from '../ui'
import { t, tk } from '@shared/i18n'

/** Manage actions: list, script editor and parameters. Changes are saved automatically. */
export function ActionsDialog() {
  const open = useDialogs((s) => s.actionsManager)
  if (!open) return null
  return <ActionsManager initial={typeof open === 'string' ? open : null} />
}

/** Actions grouped by platform, in the order of the list: Linux and Unix first, then Windows */
function platformGroups(list: readonly ActionDef[]): { platform: ActionPlatform; items: ActionDef[] }[] {
  return (['unix', 'windows'] as const)
    .map((platform) => ({ platform, items: list.filter((a) => actionPlatform(a) === platform) }))
    .filter((g) => g.items.length > 0)
}

function ActionsManager({ initial }: { initial: string | null }) {
  const actions = useActions((s) => s.actions)
  const [selected, setSelected] = useState<string | null>(initial ?? actions[0]?.id ?? null)
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState('')
  const close = (): void => useDialogs.getState().closeActionsManager()
  const current = actions.find((a) => a.id === selected) ?? null
  const shown = filter.trim() ? actions.filter((a) => a.name.toLowerCase().includes(filter.trim().toLowerCase())) : actions
  // Headings only when there are actions for both platforms
  const grouped = new Set(actions.map(actionPlatform)).size > 1
  // Full screen: the editor fills the app window; the parameters open as a panel over it
  const fullscreen = useDialogs((s) => s.actionsFullscreen) && !!current
  const setFullscreen = (on: boolean): void => useDialogs.getState().setActionsFullscreen(on)
  const [drawer, setDrawer] = useState(false)
  useEffect(() => {
    if (!fullscreen) setDrawer(false)
  }, [fullscreen])

  /** Escape steps back: autocompletion or search, then the parameter panel, then full screen, then the dialog */
  const onEscape = (e: KeyboardEvent): boolean => {
    if (closeEditorPopup(e.target)) return true
    const step = editorEscapeStep({ drawer, fullscreen })
    if (step === 'drawer') setDrawer(false)
    else if (step === 'fullscreen') setFullscreen(false)
    return step !== 'close'
  }

  useEffect(() => {
    if (selected && !actions.some((a) => a.id === selected)) setSelected(actions[0]?.id ?? null)
  }, [actions, selected])

  return (
    <Modal
      open
      onClose={close}
      width={1800}
      height={1200}
      large
      flush
      fill={fullscreen}
      onEscape={onEscape}
      noInitialFocus
      icon={<Zap size={22} className="text-accent" />}
      title={t('Actions')}
      description={t('Scripts that LinTerm transfers to the host and runs there: shell scripts over the existing SSH connection, PowerShell scripts on the Windows hosts of remote desktop sessions. No downloads on the host are required. To run an action, right-click a session or folder in the sidebar and select “Run action”.')}
      footer={
        <Button variant="primary" onClick={close} data-testid="actions-done">
          {t('Done')}
        </Button>
      }
    >
      <div className={cn('w-48 shrink-0 flex-col gap-2 border-t border-r xl:w-56 border-line bg-window p-2', fullscreen ? 'hidden' : 'flex')}>
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('Search actions')} data-clear-on-escape aria-label={t('Search actions')} />
        <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={t('Actions')}>
          {actions.length === 0 && <div className="p-2 text-xs text-fg-3">{t('No actions have been created.')}</div>}
          {platformGroups(shown).map(({ platform, items }) => (
            <div key={platform} role="group" aria-label={platform === 'windows' ? t('Windows') : t('Linux and Unix')} className="mb-2 last:mb-0" data-testid={`action-group-${platform}`}>
              {grouped && (
                <div className="flex items-center gap-1.5 px-2 pt-1 pb-1 text-[11px] font-semibold tracking-wide text-fg-3 uppercase">
                  {platform === 'windows' ? <AppWindow size={12} /> : <SquareTerminal size={12} />}
                  <span className="truncate">{platform === 'windows' ? t('Windows') : t('Linux and Unix')}</span>
                  <span className="ml-auto font-normal">{items.length}</span>
                </div>
              )}
              {items.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="option"
                  aria-selected={a.id === selected}
                  onClick={() => setSelected(a.id)}
                  data-testid="action-item"
                  className={cn(
                    'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[13px]',
                    a.id === selected ? 'bg-accent text-accent-fg' : 'hover:bg-hover'
                  )}
                >
                  <Zap size={13} className="shrink-0 opacity-70" />
                  <span className="truncate">{a.name || t('Untitled')}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <Button onClick={() => setCreating(true)} data-testid="action-new">
          <Plus size={13} /> {t('New action …')}
        </Button>
      </div>
      <div className={cn('flex min-w-0 flex-1 border-line', !fullscreen && 'border-t')} data-testid="action-editor" data-fullscreen={fullscreen ? 'true' : undefined}>
        {current ? (
          <ActionEditor
            key={current.id}
            action={current}
            fullscreen={fullscreen}
            setFullscreen={setFullscreen}
            drawer={drawer}
            setDrawer={setDrawer}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-[13px] text-fg-3">
            <Zap size={28} />
            {t('Create an action from scratch or from a template such as “Install system updates”.')}
            <Button onClick={() => setCreating(true)}>
              <Plus size={13} /> {t('New action …')}
            </Button>
          </div>
        )}
      </div>
      {creating && (
        <ActionDetailsDialog
          mode="create"
          onClose={() => setCreating(false)}
          onSubmit={(details, template) => {
            setCreating(false)
            setFilter('')
            setSelected(useActions.getState().create(template, details))
          }}
        />
      )}
    </Modal>
  )
}

const LANGUAGE_NAMES: Record<ScriptLanguage, string> = { shell: 'Shell', powershell: 'PowerShell', python: 'Python', perl: 'Perl', plain: '' }

function ActionEditor({
  action,
  fullscreen,
  setFullscreen,
  drawer,
  setDrawer
}: {
  action: ActionDef
  fullscreen: boolean
  setFullscreen: (on: boolean) => void
  drawer: boolean
  setDrawer: (open: boolean) => void
}) {
  const [draft, setDraft] = useState(action)
  const [pending, setPending] = useState(false)
  const [editing, setEditing] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [saved, setSaved] = useState<string[]>([])
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(draft)
  latest.current = draft
  const editor = useRef<ScriptEditorHandle>(null)

  const save = (next: ActionDef): void => useActions.getState().save(next)

  // Save automatically (shortly delayed); right away when switching or closing
  useEffect(() => {
    // Variables that the script already uses become parameters right away
    const params = syncParams(action.script, action.script, action)
    if (JSON.stringify(params) !== JSON.stringify(action.params)) update({ params })
    return () => {
      window.clearTimeout(timer.current)
      if (latest.current !== action) save(latest.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refreshSaved = async (): Promise<void> => setSaved(await api.actions.savedSecrets(action.id))
  useEffect(() => {
    void refreshSaved()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function update(patch: Partial<ActionDef>): void {
    const next = { ...latest.current, ...patch }
    latest.current = next
    setDraft(next)
    window.clearTimeout(timer.current)
    setPending(true)
    timer.current = window.setTimeout(() => {
      save(next)
      setPending(false)
    }, 400)
  }
  /** Saves a pending change right away and waits until the main process has it */
  const flush = async (): Promise<void> => {
    window.clearTimeout(timer.current)
    if (latest.current !== useActions.getState().actions.find((a) => a.id === action.id)) save(latest.current)
    setPending(false)
    await whenActionsSaved()
  }

  const setScript = (script: string): void => {
    const prev = latest.current
    update({ script, params: syncParams(prev.script, script, prev) })
  }

  const platform = actionPlatform(draft)
  const windows = platform === 'windows'
  const error = validateAction(draft)
  const list = useActions((s) => s.actions)
  const language = scriptLanguage(draft.script, platform)

  const vars: EditorVars = useMemo(
    () => ({
      params: draft.params.filter((p) => p.name).map((p) => ({ name: p.name, label: p.label })),
      builtins: BUILTIN_VARS.map((name) => ({ name, description: builtinVarDescription(name) }))
    }),
    [draft.params]
  )

  const remove = async (): Promise<void> => {
    const ok = await confirmDialog({ title: t('Delete “{name}”?', { name: draft.name }), confirmLabel: t('Delete'), danger: true })
    if (ok) {
      window.clearTimeout(timer.current)
      latest.current = action // do not save it again when unmounting
      useActions.getState().remove(action.id)
    }
  }

  // One tree for both layouts, so the editor keeps its undo history, cursor and scroll position
  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      {fullscreen && (
        <FullscreenHeader
          action={draft}
          pending={pending}
          drawer={drawer}
          setDrawer={setDrawer}
          exit={() => {
            setFullscreen(false)
            editor.current?.focus()
          }}
        />
      )}
      <div className="relative flex min-h-0 flex-1">
        <div className={cn('flex min-w-0 flex-1 flex-col', !fullscreen && 'gap-3 p-4')}>
          {!fullscreen && (
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[17px] font-semibold" data-testid="action-title">
                {draft.name || t('Untitled')}
              </h2>
              <p className={cn('mt-0.5 line-clamp-2 text-[13px]', draft.description ? 'text-fg-2' : 'text-fg-3')} data-testid="action-description">
                {draft.description || t('No description')}
              </p>
            </div>
            <IconButton
              label={t('Full screen')}
              shortcut={fullScreenShortcut()}
              onClick={() => {
                setFullscreen(true)
                editor.current?.focus()
              }}
              data-testid="action-fullscreen"
            >
              <Maximize2 size={14} />
            </IconButton>
            <IconButton label={t('Edit name and description')} onClick={() => setEditing(true)} data-testid="action-edit">
              <Pencil size={14} />
            </IconButton>
            <IconButton
              label={t('Duplicate')}
              onClick={() => {
                void flush()
                useActions.getState().duplicate(action.id)
              }}
            >
              <Copy size={14} />
            </IconButton>
            <IconButton
              label={t('Move up')}
              disabled={moveTarget(list, action.id, -1) === -1}
              onClick={() => {
                void flush()
                useActions.getState().move(action.id, -1)
              }}
            >
              <ArrowUp size={14} />
            </IconButton>
            <IconButton
              label={t('Move down')}
              disabled={moveTarget(list, action.id, 1) === -1}
              onClick={() => {
                void flush()
                useActions.getState().move(action.id, 1)
              }}
            >
              <ArrowDown size={14} />
            </IconButton>
            <IconButton label={t('Delete')} onClick={() => void remove()} data-testid="action-delete">
              <Trash2 size={14} />
            </IconButton>
          </div>
          )}

          <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', !fullscreen && 'rounded-lg border border-line-strong')}>
            <div className="min-h-0 flex-1">
              <ScriptEditor
                ref={editor}
                value={draft.script}
                onChange={setScript}
                vars={vars}
                label={t('Script')}
                platform={platform}
                onCursor={(line, col) => setCursor({ line, col })}
              />
            </div>
            <div className="flex h-6 shrink-0 items-center gap-3 border-t border-line bg-window px-2.5 text-[11.5px] text-fg-3">
              <span className="shrink-0 whitespace-nowrap">{t('Ln {line}, Col {col}', { line: cursor.line, col: cursor.col })}</span>
              {language !== 'plain' && (
                <span className="shrink-0" data-testid="action-language">
                  {LANGUAGE_NAMES[language]}
                </span>
              )}
              <span className="min-w-0 truncate">
                {windows
                  ? t('Runs with Windows PowerShell in a temporary working folder alongside the attached files. Parameters and variables are environment variables and PowerShell variables, e.g. $env:LINTERM_HOST or $LINTERM_HOST.')
                  : t('The interpreter is taken from the first line (e.g. #!/bin/bash); the default is sh.')}
              </span>
              {error && (
                <span className="ml-auto truncate text-warning" data-testid="action-error">
                  {error}
                </span>
              )}
              {fullscreen && (
                <span className={cn('shrink-0 whitespace-nowrap', !error && 'ml-auto')} data-testid="action-fullscreen-hint">
                  {t('Press Esc or {key} to exit full screen.', { key: fullScreenShortcut() })}
                </span>
              )}
            </div>
          </div>
        </div>

        <aside
          className={cn(
            'shrink-0 flex-col gap-4 overflow-x-hidden overflow-y-auto border-l border-line bg-window p-4',
            fullscreen ? 'absolute top-0 right-0 bottom-0 z-10 w-[360px] max-w-full shadow-[var(--shadow-pop)]' : 'w-[300px] xl:w-[360px]',
            fullscreen && !drawer ? 'hidden' : 'flex'
          )}
          aria-label={t('Parameters')}
          data-testid="action-aside"
        >
          <ParamsSection draft={draft} update={update} saved={saved} flush={flush} refreshSaved={refreshSaved} />
          <FilesSection draft={draft} update={update} />
          <Section title={t('Options')}>
            <PlatformPicker value={platform} onChange={(v) => update({ platform: v, params: syncParams(draft.script, draft.script, { ...draft, platform: v }) })} />
            {!windows && (
              <Switch
                label={t('Run with sudo')}
                description={t('Runs as root. The sudo password is requested when required; sudo is not used when logged in as root.')}
                checked={draft.sudo}
                onChange={(v) => update({ sudo: v })}
              />
            )}
          </Section>
          <div className="mt-auto flex flex-col gap-1.5 border-t border-line pt-3">
            <span className="flex items-center gap-1.5 text-xs text-fg-3">
              <Info size={12} /> {t('Always available, set by LinTerm (select to insert):')}
            </span>
            <div className="flex flex-wrap gap-1" data-testid="action-vars">
              {BUILTIN_VARS.map((v) => (
                <Tip key={v} label={builtinVarDescription(v)} side="top">
                  <button
                    type="button"
                    onClick={() => editor.current?.insertVar(v)}
                    aria-label={t('Insert {name}: {description}', { name: v, description: builtinVarDescription(v) })}
                    className="h-5 rounded bg-hover px-1.5 font-mono text-[10.5px] text-fg-2 hover:bg-active hover:text-fg"
                  >
                    {v}
                  </button>
                </Tip>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {editing && (
        <ActionDetailsDialog
          mode="edit"
          initial={{ name: draft.name, description: draft.description }}
          onClose={() => setEditing(false)}
          onSubmit={(details) => {
            setEditing(false)
            update(details)
          }}
        />
      )}
    </div>
  )
}

/** Narrow header of the editor in full screen: name, short summary, save state, parameters and exit */
function FullscreenHeader({
  action,
  pending,
  drawer,
  setDrawer,
  exit
}: {
  action: ActionDef
  pending: boolean
  drawer: boolean
  setDrawer: (open: boolean) => void
  exit: () => void
}) {
  const windows = actionPlatform(action) === 'windows'
  const language = scriptLanguage(action.script, actionPlatform(action))
  const summary = [
    LANGUAGE_NAMES[language],
    windows ? t('Windows') : t('Linux and Unix'),
    !windows && action.sudo ? t('with sudo') : ''
  ].filter(Boolean)
  return (
    <div className="drag flex h-10 shrink-0 items-center gap-2 border-b border-line bg-window pr-2 pl-3" data-testid="action-fullscreen-header">
      <WindowControls />
      <Zap size={15} className="shrink-0 text-accent" />
      <span className="min-w-0 truncate text-[13px] font-semibold" data-testid="action-fullscreen-title">
        {action.name || t('Untitled')}
      </span>
      {summary.length > 0 && <span className="min-w-0 truncate text-xs text-fg-3">{summary.join(' · ')}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-fg-3" role="status" data-testid="action-save-state">
        {pending ? (
          t('Saving …')
        ) : (
          <>
            <Check size={12} /> {t('Saved')}
          </>
        )}
      </span>
      <div className="no-drag flex shrink-0 items-center gap-1.5 pl-2">
        <Button size="sm" variant={drawer ? 'primary' : 'secondary'} aria-pressed={drawer} onClick={() => setDrawer(!drawer)} data-testid="action-params-toggle">
          <SlidersHorizontal size={12} /> {t('Parameters')}
          {action.params.length > 0 && <span className="tabular-nums opacity-80">({action.params.length})</span>}
        </Button>
        <Button size="sm" onClick={exit} data-testid="action-fullscreen-exit">
          <Minimize2 size={12} /> {t('Exit full screen')}
        </Button>
      </div>
      <WindowsControlsSpacer />
    </div>
  )
}

function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <div className="flex items-center gap-2">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {count !== undefined && count > 0 && <span className="rounded-full bg-segment px-1.5 text-[11px] font-semibold text-accent">{count}</span>}
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {children}
    </section>
  )
}

function ParamsSection({
  draft,
  update,
  saved,
  flush,
  refreshSaved
}: {
  draft: ActionDef
  update: (patch: Partial<ActionDef>) => void
  saved: string[]
  flush: () => Promise<void>
  refreshSaved: () => Promise<void>
}) {
  const shell = detectsVars(draft)
  const windows = actionPlatform(draft) === 'windows'
  const unused = unusedParams(draft)
  const defaults = new Map(scriptVars(draft).map((v) => [v.name, v.default]))
  const ignored = draft.ignoredVars ?? []

  const setParam = (i: number, patch: Partial<ActionParam>): void => update({ params: draft.params.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const removeParam = (i: number): void => {
    const p = draft.params[i]!
    const params = draft.params.filter((_, j) => j !== i)
    // A variable that the script still reads would come back at once: remember that it is not a parameter
    if (shell && !unused.has(p.name)) update({ params, ignoredVars: [...ignored, p.name] })
    else update({ params })
  }
  const restore = (name: string): void => {
    const ignoredVars = ignored.filter((n) => n !== name)
    update({ ignoredVars: ignoredVars.length ? ignoredVars : undefined, params: syncParams(draft.script, draft.script, { params: draft.params, ignoredVars, platform: draft.platform }) })
  }

  return (
    <Section
      title={t('Parameters')}
      count={draft.params.length}
      action={
        !shell && (
          <Button size="sm" onClick={() => update({ params: [...draft.params, { name: '', label: '', default: '' }] })} disabled={draft.params.length >= 30} data-testid="action-add-param">
            <Plus size={12} /> {t('Add')}
          </Button>
        )
      }
    >
      <p className="text-xs text-fg-3">
        {windows
          ? t('Created automatically for every variable that the script reads but does not set, e.g. $Server or $env:SERVER, and for every parameter in its param() block.')
          : shell
          ? t('Created automatically for every variable that the script reads, e.g. $SERVER or ${PORT:-8080}. Passed to the script as environment variables.')
          : t('Variables are detected in shell scripts only. Add the parameters of this script manually; they are passed as environment variables.')}
      </p>
      <div className="flex flex-col" data-testid="action-params">
        {draft.params.map((p, i) => (
          <ParamRow
            key={shell ? p.name : i}
            index={i}
            param={p}
            shell={shell}
            unused={unused.has(p.name)}
            lines={shell ? varLines(draft.script, p.name, draft.platform) : []}
            scriptDefault={defaults.get(p.name)}
            saved={saved.includes(p.name)}
            actionId={draft.id}
            onChange={(patch) => setParam(i, patch)}
            onRemove={() => removeParam(i)}
            flush={flush}
            refreshSaved={refreshSaved}
          />
        ))}
      </div>
      {draft.params.some((p) => p.secret) && (
        <p className="text-xs text-fg-3">{t('Secret values are saved encrypted with the master password and are masked in the output. Without a saved value, the value is requested before each run.')}</p>
      )}
      {ignored.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-fg-3" data-testid="action-ignored">
          <span className="mr-0.5">{t('Ignored, not set by LinTerm:')}</span>
          {ignored.map((n) => (
            <Tip key={n} label={t('Make {name} a parameter again', { name: n })} side="top">
              <button type="button" onClick={() => restore(n)} className="flex h-5 items-center gap-1 rounded bg-hover px-1.5 font-mono text-[11px] hover:bg-active hover:text-fg" data-testid={`action-restore-${n}`}>
                {n} <Undo2 size={10} />
              </button>
            </Tip>
          ))}
        </div>
      )}
    </Section>
  )
}

function ParamRow({
  index,
  param: p,
  shell,
  unused,
  lines,
  scriptDefault,
  saved,
  actionId,
  onChange,
  onRemove,
  flush,
  refreshSaved
}: {
  index: number
  param: ActionParam
  shell: boolean
  unused: boolean
  lines: number[]
  scriptDefault: string | undefined
  saved: boolean
  actionId: string
  onChange: (patch: Partial<ActionParam>) => void
  onRemove: () => void
  flush: () => Promise<void>
  refreshSaved: () => Promise<void>
}) {
  const [setting, setSetting] = useState(false)
  const required = isRequired(p)
  const removeLabel = shell && !unused ? t('Ignore: LinTerm does not set this variable') : t('Remove parameter')
  const forget = async (): Promise<void> => {
    const r = await api.actions.forgetSecret(actionId, p.name)
    if (!r.ok) toast.error(t('The saved value could not be removed'), r.error)
    await refreshSaved()
  }
  return (
    <div className={cn('flex flex-col gap-1 border-b border-line py-2 first:pt-0 last:border-b-0', unused && 'opacity-60')} data-testid={`action-param-${p.name || index}`}>
      <div className="flex items-start gap-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          {shell ? (
            <span className="min-w-0 rounded bg-segment px-1.5 font-mono text-[11.5px] font-semibold break-all text-accent" data-testid={`action-param-title-${p.name}`}>
              {p.name}
            </span>
          ) : (
            <Input
              className="h-6 w-full font-mono text-xs"
              value={p.name}
              placeholder="NAME"
              aria-label={t('Variable')}
              onChange={(e) => onChange({ name: e.target.value.replace(/[^A-Za-z0-9_]/g, '_') })}
              data-testid={`action-param-name-${index}`}
            />
          )}
          {(unused || lines.length > 0) && (
            <span className="text-[11px] whitespace-nowrap text-fg-3">
              {unused
                ? t('Not used in the script')
                : lines.length === 1
                  ? t('Line {lines}', { lines: lines[0]! })
                  : t('Lines {lines}', { lines: lines.slice(0, 4).join(', ') + (lines.length > 4 ? ' …' : '') })}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <RowToggle
            on={!!p.secret}
            label={t('Secret')}
            tip={p.secret ? t('Secret: saved encrypted and masked in the output') : t('Make secret, e.g. for passwords and tokens')}
            onClick={async () => {
              onChange(p.secret ? { secret: false, required: undefined } : { secret: true, default: '', required: undefined })
              await flush()
              await refreshSaved()
            }}
            testId={`action-param-secret-${p.name || index}`}
          >
            <Lock size={12} />
          </RowToggle>
          <RowToggle
            on={required}
            label={t('Required')}
            tip={required ? t('Required: a value must be entered before the action runs') : t('Optional: the action also runs without a value')}
            onClick={() => onChange(p.secret ? { required: required ? false : undefined } : { required: required ? undefined : true })}
            testId={`action-param-required-${p.name || index}`}
          >
            <Asterisk size={12} />
          </RowToggle>
          <Tip label={removeLabel} side="top">
            <button
              type="button"
              aria-label={removeLabel}
              onClick={onRemove}
              className="flex h-5 w-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
              data-testid={`action-param-remove-${p.name || index}`}
            >
              {shell && !unused ? <EyeOff size={12} /> : <X size={12} />}
            </button>
          </Tip>
        </div>
      </div>
      <Input
        className="h-[26px] text-[12.5px]"
        value={p.label}
        placeholder={t('Label')}
        aria-label={t('Label of {name}', { name: p.name })}
        onChange={(e) => onChange({ label: e.target.value })}
        data-testid={`action-param-label-${p.name || index}`}
      />
      {p.secret ? (
        saved ? (
          <div className="flex h-[26px] items-center gap-1 rounded-md bg-success/10 pr-0.5 pl-2 text-success" data-testid={`action-param-saved-${p.name}`}>
            <Lock size={11} className="shrink-0" />
            <span className="tracking-widest">••••••</span>
            <Tip label={t('Change …')} side="top">
              <button type="button" aria-label={t('Change …')} onClick={() => setSetting(true)} className="ml-auto flex h-5 w-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg" data-testid={`action-param-change-${p.name}`}>
                <Pencil size={11} />
              </button>
            </Tip>
            <Tip label={t('Remove saved value')} side="top">
              <button type="button" aria-label={t('Remove saved value')} onClick={() => void forget()} className="flex h-5 w-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg" data-testid={`action-param-forget-${p.name}`}>
                <X size={11} />
              </button>
            </Tip>
          </div>
        ) : (
          <Button size="sm" className="h-[26px]" onClick={() => setSetting(true)} disabled={!p.name} data-testid={`action-param-set-${p.name}`}>
            <KeyRound size={12} /> {t('Save value …')}
          </Button>
        )
      ) : (
        <div className="relative">
          <Input
            className={cn('h-[26px] pr-7 text-[12px]', p.default && 'font-mono')}
            value={p.default}
            placeholder={scriptDefault !== undefined ? scriptDefault : required ? t('Required when running') : t('Ask when running')}
            aria-label={t('Default value of {name}', { name: p.name })}
            onChange={(e) => onChange({ default: e.target.value })}
            data-testid={`action-param-default-${p.name || index}`}
          />
          <BuiltinVarMenu onPick={(name) => onChange({ default: p.default + '${' + name + '}' })} testId={`action-param-var-${p.name || index}`} />
        </div>
      )}
      {setting && (
        <SecretValueDialog
          label={p.label || p.name}
          replacing={saved}
          onClose={() => setSetting(false)}
          onSave={async (value) => {
            await flush()
            const r = await api.actions.saveSecret(actionId, p.name, value)
            await refreshSaved()
            return r.ok ? null : r.error
          }}
        />
      )}
    </div>
  )
}

/** Where the action runs: one option per line, so that long labels and translations wrap instead of overflowing */
function PlatformPicker({ value, onChange }: { value: ActionPlatform; onChange: (v: ActionPlatform) => void }) {
  const options: { value: ActionPlatform; label: string; hint: string }[] = [
    { value: 'unix', label: t('Linux and Unix (shell script)'), hint: t('Linux, macOS and other Unix hosts of SSH sessions.') },
    {
      value: 'windows',
      label: t('Windows (PowerShell)'),
      hint: t('Windows hosts of remote desktop sessions, over PowerShell Remoting (LinTerm on Windows) or as a copy on the remote desktop.')
    }
  ]
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-fg-2" id="action-platform-label">
        {t('Runs on')}
      </span>
      <div role="radiogroup" aria-labelledby="action-platform-label" className="flex flex-col gap-1.5" data-testid="action-platform">
        {options.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={o.label}
              onClick={() => !on && onChange(o.value)}
              className={cn(
                'flex items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors',
                on ? 'bg-segment ring-1 ring-accent/45 ring-inset' : 'ring-1 ring-line ring-inset hover:bg-hover'
              )}
            >
              <span className={cn('mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border', on ? 'border-accent' : 'border-line-strong')}>
                {on && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={cn('text-xs font-medium', on ? 'text-accent' : 'text-fg')}>{o.label}</span>
                <span className="text-[11.5px] leading-snug text-fg-3">{o.hint}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Small switch between a normal and a secret parameter */
/** Small on/off icon button in the header of a parameter row */
function RowToggle({ on, label, tip, onClick, testId, children }: { on: boolean; label: string; tip: string; onClick: () => void | Promise<void>; testId: string; children: ReactNode }) {
  return (
    <Tip label={tip} side="top">
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        onClick={() => void onClick()}
        className={cn('flex h-5 w-5 items-center justify-center rounded', on ? 'bg-segment text-accent ring-1 ring-accent/45 ring-inset' : 'text-fg-3 hover:bg-hover hover:text-fg')}
        data-testid={testId}
      >
        {children}
      </button>
    </Tip>
  )
}

/** Built-in variables that make sense in a default value (the working folder and the action name do not) */
const DEFAULT_VARS = BUILTIN_VARS.filter((v) => v !== 'LINTERM_WORKDIR' && v !== 'LINTERM_ACTION')

/** Menu in the default value field that inserts a reference to a built-in variable */
function BuiltinVarMenu({ onPick, testId }: { onPick: (name: BuiltinVar) => void; testId: string }) {
  return (
    <DropdownMenu.Root>
      <Tip label={t('Insert session variable')} side="top">
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={t('Insert session variable')}
            className="absolute top-1/2 right-0.5 flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
            data-testid={testId}
          >
            <Braces size={12} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={cn(menuContentClass, 'max-w-[380px]')}>
          <div className="px-2 pt-1 pb-1.5 text-[11px] text-fg-3">{t('Replaced with the value of each session when the action runs.')}</div>
          {DEFAULT_VARS.map((v) => (
            <DropdownMenu.Item key={v} className={menuItemClass} onSelect={() => onPick(v)} data-testid={`builtin-var-${v}`}>
              <span className="font-mono text-[11.5px]">{v}</span>
              <span className="ml-auto truncate pl-4 text-[11px] opacity-70">{builtinVarShort(v)}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** Short description for the menu; the full one is too long for a menu entry */
function builtinVarShort(name: BuiltinVar): string {
  switch (name) {
    case 'LINTERM_SESSION':
      return t('Name of the session')
    case 'LINTERM_SESSION_ID':
      return t('Internal ID of the session')
    case 'LINTERM_FOLDER':
      return t('Folder in the session list')
    case 'LINTERM_PROTOCOL':
      return t('Protocol of the connection')
    case 'LINTERM_HOST':
      return t('Host name or IP address')
    case 'LINTERM_PORT':
      return t('Port from the session')
    case 'LINTERM_USER':
      return t('Logged-in username')
    case 'LINTERM_ACTION':
      return t('Name of the action')
    case 'LINTERM_WORKDIR':
      return t('Working folder')
  }
}

function SecretValueDialog({ label, replacing, onClose, onSave }: { label: string; replacing: boolean; onClose: () => void; onSave: (value: string) => Promise<string | null> }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (): Promise<void> => {
    if (!value || busy) return
    setBusy(true)
    setError(null)
    const err = await onSave(value)
    setBusy(false)
    if (err) setError(err)
    else onClose()
  }
  return (
    <Modal
      open
      onClose={onClose}
      width={420}
      icon={<KeyRound size={22} className="text-accent" />}
      title={replacing ? t('Replace the saved value of “{name}”', { name: label }) : t('Save the value of “{name}”', { name: label })}
      description={t('The value is saved encrypted with the master password and used on every run. It is masked in the output.')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" disabled={!value || busy} onClick={() => void submit()} data-testid="secret-value-save">
            {t('Save')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label={t('Value')} error={error}>
          <Input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} data-testid="secret-value-input" />
        </Field>
      </form>
    </Modal>
  )
}

function FilesSection({ draft, update }: { draft: ActionDef; update: (patch: Partial<ActionDef>) => void }) {
  const addFiles = async (): Promise<void> => {
    const paths = await api.actions.pickFiles()
    if (paths?.length) update({ files: [...draft.files, ...paths.filter((p) => !draft.files.includes(p))] })
  }
  return (
    <Section
      title={t('Attached files')}
      count={draft.files.length}
      action={
        <Button size="sm" onClick={() => void addFiles()} data-testid="action-add-files">
          <FilePlus2 size={12} /> {t('Add files …')}
        </Button>
      }
    >
      {draft.files.map((f) => (
        <div key={f} className="flex items-center gap-2 rounded-md bg-elevated px-2 py-1 text-xs" title={f}>
          <FileText size={13} className="shrink-0 text-fg-3" />
          <span className="min-w-0 flex-1 truncate font-mono">{baseName(f)}</span>
          <button
            type="button"
            aria-label={t('Remove {name}', { name: baseName(f) })}
            onClick={() => update({ files: draft.files.filter((x) => x !== f) })}
            className="flex h-5 w-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
          >
            <X size={12} />
          </button>
        </div>
      ))}
      {draft.files.length === 0 && <p className="text-xs text-fg-3">{t('Copied next to the script on the host on every run, e.g. ./install.sh.')}</p>}
    </Section>
  )
}

const START_OPTIONS: { value: ActionTemplate; label: string; testId: string }[] = [
  { value: 'empty', label: tk('Empty shell script (Linux and Unix)'), testId: 'action-new-empty' },
  { value: 'emptyWindows', label: tk('Empty PowerShell script (Windows)'), testId: 'action-new-empty-windows' },
  { value: 'updates', label: tk('Template: install system updates'), testId: 'action-new-updates' },
  { value: 'windowsInfo', label: tk('Template: show Windows system information'), testId: 'action-new-windows-info' }
]

/** Name and description that a template brings along (empty templates bring none) */
function templateDetails(template: ActionTemplate): { name: string; description: string } {
  if (template === 'empty' || template === 'emptyWindows') return { name: '', description: '' }
  const a = TEMPLATES[template]('x')
  return { name: a.name, description: a.description }
}

/** Name and description of a new action (then the editor opens), or editing them later */
function ActionDetailsDialog({
  mode,
  initial,
  onClose,
  onSubmit
}: {
  mode: 'create' | 'edit'
  initial?: { name: string; description: string }
  onClose: () => void
  onSubmit: (details: { name: string; description: string }, template: ActionTemplate) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [template, setTemplate] = useState<ActionTemplate>('empty')

  const pickTemplate = (next: ActionTemplate): void => {
    // Take over the template's name and description unless the user has typed their own
    const before = templateDetails(template)
    if (name === before.name && description === before.description) {
      const d = templateDetails(next)
      setName(d.name)
      setDescription(d.description)
    }
    setTemplate(next)
  }
  const submit = (): void => {
    if (name.trim()) onSubmit({ name: name.trim(), description: description.trim() }, template)
  }
  return (
    <Modal
      open
      onClose={onClose}
      width={460}
      icon={mode === 'create' ? <Plus size={22} className="text-accent" /> : <Pencil size={20} className="text-accent" />}
      title={mode === 'create' ? t('New action') : t('Edit name and description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" disabled={!name.trim()} onClick={submit} data-testid="action-details-submit">
            {mode === 'create' ? t('Create and edit script') : t('Save')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label={t('Name')}>
          <Input autoFocus value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Register monitoring agent')} data-testid="action-details-name" />
        </Field>
        <Field label={t('Description (optional)')}>
          <textarea
            value={description}
            maxLength={2000}
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
            data-testid="action-details-description"
            className="w-full resize-none rounded-md border border-line-strong bg-input px-2 py-1.5 text-[13px] text-fg transition-shadow focus:border-accent focus:shadow-[var(--focus-ring)]"
          />
        </Field>
        {mode === 'create' && (
          <Field label={t('Start with')} group>
            <div role="radiogroup" className="flex flex-col gap-1">
              {START_OPTIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={template === item.value}
                  onClick={() => pickTemplate(item.value)}
                  data-testid={item.testId}
                  className={cn(
                    'flex h-7 items-center gap-2 rounded-md px-2.5 text-left text-[13px]',
                    template === item.value ? 'bg-segment text-accent ring-1 ring-accent/45 ring-inset' : 'hover:bg-hover'
                  )}
                >
                  <span className={cn('h-3 w-3 shrink-0 rounded-full border', template === item.value ? 'border-[4px] border-accent' : 'border-line-strong')} />
                  {t(item.label)}
                </button>
              ))}
            </div>
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
