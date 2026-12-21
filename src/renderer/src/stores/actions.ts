import { create } from 'zustand'
import { emptyAction, moveTarget, emptyWindowsAction, systemUpdatesTemplate, windowsSystemInfoTemplate, type ActionDef } from '@shared/actions'
import { newId } from '@shared/tree'
import { api } from '@/lib/util'
import { toast } from './toasts'
import { t } from '@shared/i18n'

export type ActionTemplate = 'empty' | 'emptyWindows' | 'updates' | 'windowsInfo'

export const TEMPLATES: Record<ActionTemplate, (id: string) => ActionDef> = {
  empty: emptyAction,
  emptyWindows: emptyWindowsAction,
  updates: systemUpdatesTemplate,
  windowsInfo: windowsSystemInfoTemplate
}

interface ActionsState {
  actions: ActionDef[]
  loaded: boolean
  load(): Promise<void>
  /** New action (empty or from a template), optionally with name and description; returns the ID */
  create(template?: ActionTemplate, details?: { name: string; description: string }): string
  save(action: ActionDef): void
  remove(id: string): void
  duplicate(id: string): string | null
  move(id: string, delta: -1 | 1): void
}

let saveChain: Promise<unknown> = Promise.resolve()

function persist(): void {
  const { actions, loaded } = useActions.getState()
  if (!loaded) return
  const snapshot = { version: 1 as const, actions }
  saveChain = saveChain.then(async () => {
    try {
      const r = await api.actions.save(snapshot)
      if (!r.ok) toast.error(t('Actions could not be saved'), r.error)
    } catch (err) {
      toast.error(t('Actions could not be saved'), String(err))
    }
  })
}

/** Wartet, bis alle Änderungen beim Main-Prozess angekommen sind (vor dem Ausführen). */
export function whenActionsSaved(): Promise<void> {
  return saveChain.then(() => undefined)
}

function setActions(actions: ActionDef[]): void {
  useActions.setState({ actions })
  persist()
}

export const useActions = create<ActionsState>((set, get) => ({
  actions: [],
  loaded: false,

  async load() {
    try {
      const data = await api.actions.load()
      set({ actions: data.actions, loaded: true })
    } catch (err) {
      set({ loaded: true })
      toast.error(t('Actions could not be loaded'), String(err))
    }
  },

  create(template = 'empty', details) {
    const id = newId()
    const action = { ...TEMPLATES[template](id), ...details }
    setActions([...get().actions, action])
    return id
  },

  save(action) {
    const list = get().actions
    setActions(list.some((a) => a.id === action.id) ? list.map((a) => (a.id === action.id ? action : a)) : [...list, action])
  },

  remove(id) {
    setActions(get().actions.filter((a) => a.id !== id))
  },

  duplicate(id) {
    const list = get().actions
    const i = list.findIndex((a) => a.id === id)
    if (i === -1) return null
    const copy: ActionDef = { ...structuredClone(list[i]!), id: newId(), name: `${list[i]!.name} (Kopie)` }
    setActions([...list.slice(0, i + 1), copy, ...list.slice(i + 1)])
    return copy.id
  },

  move(id, delta) {
    const list = [...get().actions]
    const i = list.findIndex((a) => a.id === id)
    const j = moveTarget(list, id, delta)
    if (i === -1 || j === -1) return
    ;[list[i], list[j]] = [list[j]!, list[i]!]
    setActions(list)
  }
}))

export function getAction(id: string): ActionDef | undefined {
  return useActions.getState().actions.find((a) => a.id === id)
}
