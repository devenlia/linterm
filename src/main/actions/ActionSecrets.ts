import { randomUUID } from 'node:crypto'
import { actionSecretId, isRequired, type ActionDef } from '@shared/actions'
import type { Result } from '@shared/types'
import { t } from '@shared/i18n'

/** Vault access for saved values of secret parameters (entry IDs from `actionSecretId`). */
export interface ActionSecretVault {
  isSaved(id: string): Promise<boolean>
  /** `undefined` if nothing is saved or the master password was not entered */
  get(id: string): Promise<string | undefined>
  /** Throws if the value could not be saved */
  set(id: string, value: string): Promise<void>
  remove(id: string): Promise<void>
}

interface Staged {
  actionId: string
  values: Map<string, string>
}

/**
 * Values of secret parameters.
 *
 * Values entered in the run dialog are handed over once and kept here, in the main process,
 * under a random token. The renderer only keeps the token (to run the action again from the
 * same tab) and releases it when the last tab that uses it is closed. Saved values are read from
 * the vault when the action starts and are never sent to the renderer.
 */
export class ActionSecrets {
  private readonly staged = new Map<string, Staged>()

  constructor(private readonly vault: ActionSecretVault) {}

  /** Names of the secret parameters that have a saved value */
  async saved(action: ActionDef): Promise<string[]> {
    const names: string[] = []
    for (const p of action.params) {
      if (p.secret && (await this.vault.isSaved(actionSecretId(action.id, p.name)))) names.push(p.name)
    }
    return names
  }

  /**
   * Takes the entered values (empty = use the saved value) and saves those listed in `save`.
   * Returns a token for `resolve`, or null if no value was entered.
   */
  async stage(action: ActionDef, values: Record<string, string>, save: readonly string[]): Promise<Result<string | null>> {
    const entered = new Map<string, string>()
    for (const p of action.params) {
      const v = values[p.name]
      if (p.secret && v !== undefined && v !== '') entered.set(p.name, v)
    }
    for (const [name, value] of entered) {
      if (!save.includes(name)) continue
      try {
        await this.vault.set(actionSecretId(action.id, name), value)
      } catch (err) {
        return { ok: false, error: (err as Error).message }
      }
    }
    if (entered.size === 0) return { ok: true, value: null }
    const token = randomUUID()
    this.staged.set(token, { actionId: action.id, values: entered })
    return { ok: true, value: token }
  }

  release(token: string): void {
    this.staged.delete(token)
  }

  /** Values of all secret parameters of the action: entered ones first, else saved ones, else empty for optional ones. */
  async resolve(action: ActionDef, token: string | null): Promise<Result<Record<string, string>>> {
    const staged = token ? this.staged.get(token) : undefined
    const entered = staged?.actionId === action.id ? staged.values : undefined
    const out: Record<string, string> = {}
    for (const p of action.params) {
      if (!p.secret) continue
      const value = entered?.get(p.name) ?? (await this.vault.get(actionSecretId(action.id, p.name)))
      if (value === undefined && !isRequired(p)) {
        out[p.name] = ''
        continue
      }
      if (value === undefined) {
        return {
          ok: false,
          error: t('No value is available for the secret parameter “{name}”. Run the action again from the menu and enter the value.', { name: p.label || p.name })
        }
      }
      out[p.name] = value
    }
    return { ok: true, value: out }
  }

  /** Saves the value of a secret parameter of the action */
  async save(action: ActionDef, name: string, value: string): Promise<Result> {
    if (!action.params.some((p) => p.secret && p.name === name)) {
      return { ok: false, error: t('“{name}” is not a secret parameter of this action.', { name }) }
    }
    try {
      await this.vault.set(actionSecretId(action.id, name), value)
      return { ok: true, value: undefined }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  }

  async forget(actionId: string, name: string): Promise<void> {
    await this.vault.remove(actionSecretId(actionId, name))
  }
}
