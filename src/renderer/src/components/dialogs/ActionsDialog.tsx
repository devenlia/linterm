import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ArrowDown, ArrowUp, Copy, FilePlus2, FileText, ListPlus, Minus, Plus, Sparkles, Trash2, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  actionPlatform,
  baseName,
  BUILTIN_VARS,
  builtinVarDescription,
  labelFromName,
  undefinedScriptVars,
  validateAction,
  type ActionDef,
  type ScriptVar
} from '@shared/actions'
import { api, cn } from '@/lib/util'
import { useActions, type ActionTemplate } from '@/stores/actions'
import { confirmDialog, useDialogs } from '@/stores/dialogs'
import { Button, Field, IconButton, Input, menuContentClass, menuItemClass, Modal, Segmented, Switch } from '../ui'
import { t } from '@shared/i18n'

/** Aktionen anlegen und bearbeiten. Änderungen werden automatisch gespeichert. */
export function ActionsDialog() {
  const open = useDialogs((s) => s.actionsManager)
  if (!open) return null
  return <ActionsManager initial={typeof open === 'string' ? open : null} />
}

function ActionsManager({ initial }: { initial: string | null }) {
  const actions = useActions((s) => s.actions)
  const [selected, setSelected] = useState<string | null>(initial ?? actions[0]?.id ?? null)
  const close = (): void => useDialogs.getState().closeActionsManager()
  const current = actions.find((a) => a.id === selected) ?? null

  useEffect(() => {
    if (selected && !actions.some((a) => a.id === selected)) setSelected(actions[0]?.id ?? null)
  }, [actions, selected])

  const create = (template: ActionTemplate): void => setSelected(useActions.getState().create(template))

  return (
    <Modal
      open
      onClose={close}
      width={900}
      icon={<Zap size={24} className="text-accent" />}
      title={t('Actions')}
      description={t('Scripts that LinTerm transfers to the host and runs there: shell scripts over the existing SSH connection, PowerShell scripts on the Windows hosts of remote desktop sessions. No downloads on the host are required. To run an action, right-click a session or folder in the sidebar and select “Run action”.')}
      footer={
        <Button variant="primary" onClick={close} data-testid="actions-done">
          {t('Done')}
        </Button>
      }
    >
      {/* Feste Höhe: Liste und Editor scrollen getrennt, der Dialog selbst nicht */}
      <div className="flex h-[min(600px,calc(85vh-190px))] min-h-[300px] gap-4">
        <div className="flex w-56 shrink-0 flex-col gap-2">
          <div className="flex-1 overflow-y-auto rounded-lg bg-window p-1" role="listbox" aria-label={t('Actions')}>
            {actions.length === 0 && <div className="p-3 text-xs text-fg-3">{t('No actions have been created.')}</div>}
            {actions.map((a) => (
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
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button data-testid="action-new">
                <Plus size={13} /> {t('New action')}
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className={menuContentClass} sideOffset={4} align="start">
                <DropdownMenu.Item className={menuItemClass} onSelect={() => create('empty')} data-testid="action-new-empty">
                  <FileText size={14} /> {t('Empty action')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItemClass} onSelect={() => create('emptyWindows')} data-testid="action-new-empty-windows">
                  <FileText size={14} /> {t('Empty Windows action')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItemClass} onSelect={() => create('updates')} data-testid="action-new-updates">
                  <Sparkles size={14} /> {t('Template: install system updates')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={menuItemClass} onSelect={() => create('windowsInfo')} data-testid="action-new-windows-info">
                  <Sparkles size={14} /> {t('Template: show Windows system information')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        <div className="-mr-2 min-w-0 flex-1 overflow-y-auto pt-0.5 pr-2 pl-0.5" data-testid="action-editor">
          {current ? (
            <ActionEditor key={current.id} action={current} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[13px] text-fg-3">
              <Zap size={28} />
              {t('Create an action from scratch or from a template such as “Install system updates”.')}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

function ActionEditor({ action }: { action: ActionDef }) {
  const [draft, setDraft] = useState(action)
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(draft)
  latest.current = draft

  // Automatisch speichern (kurz verzögert); beim Wechseln/Schließen sofort
  useEffect(() => {
    return () => {
      window.clearTimeout(timer.current)
      if (latest.current !== action) useActions.getState().save(latest.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const update = (patch: Partial<ActionDef>): void => {
    const next = { ...latest.current, ...patch }
    latest.current = next
    setDraft(next)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => useActions.getState().save(next), 400)
  }
  /** Ausstehende Änderung sofort speichern */
  const flush = (): void => {
    window.clearTimeout(timer.current)
    if (latest.current !== action) useActions.getState().save(latest.current)
  }

  const windows = actionPlatform(draft) === 'windows'
  const error = validateAction(draft)
  const missing = undefinedScriptVars(draft)
  const script = useRef<HTMLTextAreaElement>(null)

  /** Adds variables that the script uses as parameters (at most 30 parameters in total) */
  const addParams = (vars: readonly ScriptVar[]): void => {
    const room = Math.max(0, 30 - draft.params.length)
    const added = vars.slice(0, room).map((v) => ({ name: v.name, label: labelFromName(v.name), default: v.default ?? '' }))
    if (added.length) update({ params: [...draft.params, ...added] })
  }

  /** Inserts a variable reference at the cursor of the script */
  const insertVar = (name: string): void => {
    const el = script.current
    if (!el) return
    const { selectionStart: a, selectionEnd: b } = el
    const text = windows ? `$env:${name}` : `\${${name}}`
    update({ script: el.value.slice(0, a) + text + el.value.slice(b) })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(a + text.length, a + text.length)
    })
  }
  const list = useActions((s) => s.actions)
  const index = list.findIndex((a) => a.id === action.id)

  const addFiles = async (): Promise<void> => {
    const paths = await api.actions.pickFiles()
    if (paths?.length) update({ files: [...draft.files, ...paths.filter((p) => !draft.files.includes(p))] })
  }

  const remove = async (): Promise<void> => {
    const ok = await confirmDialog({ title: t('Delete “{name}”?', { name: draft.name }), confirmLabel: t('Delete'), danger: true })
    if (ok) {
      window.clearTimeout(timer.current)
      latest.current = action // nicht beim Aufräumen wieder speichern
      useActions.getState().remove(action.id)
    }
  }

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-end gap-2">
        <Field label={t('Name')} className="flex-1">
          <Input value={draft.name} onChange={(e) => update({ name: e.target.value })} data-testid="action-name" />
        </Field>
        <IconButton
          label={t('Move up')}
          disabled={index <= 0}
          onClick={() => {
            flush()
            useActions.getState().move(action.id, -1)
          }}
        >
          <ArrowUp size={14} />
        </IconButton>
        <IconButton
          label={t('Move down')}
          disabled={index === -1 || index >= list.length - 1}
          onClick={() => {
            flush()
            useActions.getState().move(action.id, 1)
          }}
        >
          <ArrowDown size={14} />
        </IconButton>
        <IconButton
          label={t('Duplicate')}
          onClick={() => {
            flush()
            useActions.getState().duplicate(action.id)
          }}
        >
          <Copy size={14} />
        </IconButton>
        <IconButton label={t('Delete')} onClick={() => void remove()} data-testid="action-delete">
          <Trash2 size={14} />
        </IconButton>
      </div>
      <Field label={t('Description (optional)')}>
        <Input value={draft.description} onChange={(e) => update({ description: e.target.value })} />
      </Field>
      <Field
        label={t('Runs on')}
        hint={
          windows
            ? t('Windows hosts of remote desktop sessions, over PowerShell Remoting (LinTerm on Windows) or as a copy on the remote desktop.')
            : t('Linux, macOS and other Unix hosts of SSH sessions.')
        }
      >
        <div data-testid="action-platform">
          <Segmented
            value={actionPlatform(draft)}
            onChange={(v) => update({ platform: v })}
            options={[
              { value: 'unix', label: <span className="whitespace-nowrap">{t('Linux and Unix (shell script)')}</span> },
              { value: 'windows', label: <span className="whitespace-nowrap">{t('Windows (PowerShell)')}</span> }
            ]}
          />
        </div>
      </Field>
      <Field
        label={t('Script')}
        group
        hint={
          windows
            ? t('Runs with Windows PowerShell in a temporary working folder alongside the attached files. Parameters and variables are environment variables, e.g. $env:LINTERM_HOST.')
            : t('Runs in the working folder alongside the attached files. The interpreter is taken from the first line (e.g. #!/bin/bash); the default is sh.')
        }
      >
        <textarea
          ref={script}
          aria-label={t('Script')}
          value={draft.script}
          spellCheck={false}
          onChange={(e) => update({ script: e.target.value })}
          onKeyDown={(e) => {
            // Tab rückt ein statt den Fokus zu wechseln
            if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
              e.preventDefault()
              const el = e.currentTarget
              const { selectionStart: a, selectionEnd: b } = el
              const value = el.value.slice(0, a) + '  ' + el.value.slice(b)
              update({ script: value })
              requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2))
            }
          }}
          rows={12}
          data-testid="action-script"
          className="w-full resize-y rounded-md border border-line-strong bg-input px-2 py-1.5 font-mono text-xs leading-relaxed text-fg transition-shadow focus:border-accent focus:shadow-[var(--focus-ring)]"
        />
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('Variables')} data-testid="action-vars">
          <span className="mr-1 text-xs text-fg-3">{t('Insert variable:')}</span>
          {BUILTIN_VARS.map((v) => (
            <VarChip key={v} name={v} title={builtinVarDescription(v)} onClick={() => insertVar(v)} />
          ))}
          {draft.params
            .filter((p) => p.name)
            .map((p) => (
              <VarChip key={`p:${p.name}`} name={p.name} title={p.label || t('Parameter')} param onClick={() => insertVar(p.name)} />
            ))}
        </div>
      </Field>

      <Field label={t('Attached files')} group hint={t('Read from this computer on every run and placed next to the script on the host under their original name (e.g. ./install.sh).')}>
        <div className="flex flex-col gap-1">
          {draft.files.map((f) => (
            <div key={f} className="flex items-center gap-2 rounded-md bg-window px-2 py-1 text-xs">
              <FileText size={13} className="shrink-0 text-fg-3" />
              <span className="font-mono">{baseName(f)}</span>
              <span className="min-w-0 flex-1 truncate text-fg-3" title={f}>
                {f}
              </span>
              <button
                type="button"
                aria-label={t('Remove {name}', { name: baseName(f) })}
                onClick={() => update({ files: draft.files.filter((x) => x !== f) })}
                className="flex h-5 w-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
              >
                <Minus size={12} />
              </button>
            </div>
          ))}
          <div>
            <Button size="sm" onClick={() => void addFiles()} data-testid="action-add-files">
              <FilePlus2 size={12} /> {t('Add files …')}
            </Button>
          </div>
        </div>
      </Field>

      <Field label={t('Parameters')} group hint={t('Requested before each run and passed to the script as environment variables. Values of secret parameters are not saved in the action; they can be saved encrypted with the master password and are masked in the output.')}>
        <div className="flex flex-col gap-1.5">
          {draft.params.length > 0 && (
            <div className="grid grid-cols-[1fr_1.3fr_1.3fr_auto_auto] gap-1.5 text-[11px] text-fg-3">
              <span>{t('Variable')}</span>
              <span>{t('Label')}</span>
              <span>{t('Default value')}</span>
              <span>{t('Secret')}</span>
              <span className="w-5" />
            </div>
          )}
          {draft.params.map((p, i) => {
            const set = (patch: Partial<typeof p>): void => update({ params: draft.params.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
            return (
              <div key={i} className="grid grid-cols-[1fr_1.3fr_1.3fr_auto_auto] items-center gap-1.5">
                <Input className="font-mono" value={p.name} placeholder="NAME" onChange={(e) => set({ name: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} data-testid={`action-param-name-${i}`} />
                <Input value={p.label} placeholder={t('e.g. Target version')} onChange={(e) => set({ label: e.target.value })} />
                <Input
                  value={p.secret ? '' : p.default}
                  disabled={!!p.secret}
                  placeholder={p.secret ? t('Entered when running') : undefined}
                  onChange={(e) => set({ default: e.target.value })}
                  data-testid={`action-param-default-${i}`}
                />
                <input
                  type="checkbox"
                  className="mx-auto h-3.5 w-3.5 accent-[var(--accent)]"
                  aria-label={t('Secret')}
                  title={t('Secret value: entered when running, not saved in the action, masked in the output.')}
                  checked={!!p.secret}
                  onChange={(e) => set(e.target.checked ? { secret: true, default: '' } : { secret: false })}
                  data-testid={`action-param-secret-${i}`}
                />
                <button
                  type="button"
                  aria-label={t('Remove parameter')}
                  onClick={() => update({ params: draft.params.filter((_, j) => j !== i) })}
                  className="flex h-5 w-5 items-center justify-center rounded text-fg-3 hover:bg-hover hover:text-fg"
                >
                  <Minus size={12} />
                </button>
              </div>
            )
          })}
          {missing.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-md bg-accent/10 px-3 py-2 text-xs" data-testid="action-detected">
              <span>{t('The script uses variables that are not parameters. Add them so that their values are requested before each run.')}</span>
              <div className="flex flex-wrap items-center gap-1">
                {missing.map((v) => (
                  <button
                    key={v.name}
                    type="button"
                    onClick={() => addParams([v])}
                    title={t('Add {name} as a parameter', { name: v.name })}
                    data-testid={`action-detected-${v.name}`}
                    className="flex h-5 items-center gap-1 rounded bg-window px-1.5 font-mono text-[11px] hover:bg-hover"
                  >
                    <Plus size={10} /> {v.name}
                  </button>
                ))}
                {missing.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => addParams(missing)} data-testid="action-detected-add-all">
                    <ListPlus size={12} /> {t('Add all')}
                  </Button>
                )}
              </div>
            </div>
          )}
          <div>
            <Button size="sm" onClick={() => update({ params: [...draft.params, { name: '', label: '', default: '' }] })} data-testid="action-add-param">
              <Plus size={12} /> {t('Add parameter')}
            </Button>
          </div>
        </div>
      </Field>

      {!windows && (
      <div className="rounded-lg bg-window px-3 py-1">
        <Switch
          label={t('Run with sudo')}
          description={t('Runs as root. The sudo password is requested when required; sudo is not used when logged in as root.')}
          checked={draft.sudo}
          onChange={(v) => update({ sudo: v })}
        />
      </div>
      )}

      {error && (
        <div className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning" data-testid="action-error">
          {error}
        </div>
      )}
    </div>
  )
}

/** Variable that is inserted into the script when selected */
function VarChip({ name, title, param = false, onClick }: { name: string; title: string; param?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={t('Insert {name}: {description}', { name, description: title })}
      className={cn(
        'flex h-5 items-center rounded px-1.5 font-mono text-[11px] hover:bg-hover hover:text-fg',
        param ? 'bg-accent/10 text-fg-2' : 'bg-window text-fg-3'
      )}
    >
      ${name}
    </button>
  )
}
