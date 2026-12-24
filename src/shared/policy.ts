import type { Settings } from './types'

/**
 * Restrictions that an administrator sets for this installation. The main process enforces them
 * (src/main/policy.ts, ipc.ts); the user interface only shows them. LinTerm itself has no source
 * for restrictions: without one, everything is allowed.
 */

export const POLICY_FEATURES = ['savedPasswords', 'actions', 'fileTransfer', 'sudoMode', 'sessionExport', 'connections'] as const
export type PolicyFeature = (typeof POLICY_FEATURES)[number]

/** Settings that can have a fixed value */
export const POLICY_SETTINGS = ['sessionLog', 'sessionLogLocal', 'sessionLogDir', 'updateCheck', 'sharedSources'] as const
export type PolicySettings = Partial<Pick<Settings, (typeof POLICY_SETTINGS)[number]>>

export interface PolicyState {
  /** Functions that are turned off */
  blocked: PolicyFeature[]
  /** Settings with a fixed value */
  settings: PolicySettings
  /** Saved passwords are locked after at most this many minutes */
  maxAutoLockMinutes?: number
}

export const NO_POLICY: PolicyState = { blocked: [], settings: {} }

/** Setting that the user cannot change */
export function isManagedSetting(policy: PolicyState, key: keyof Settings): boolean {
  return Object.hasOwn(policy.settings, key)
}

/** Auto-lock with the limit of the policy; 0 (never) is the longest time */
function limitAutoLock(minutes: number, max: number | undefined): number {
  if (max === undefined) return minutes
  return minutes === 0 || minutes > max ? max : minutes
}

/** The settings in effect: those of the user with the fixed values and limits of the policy */
export function applyPolicy(settings: Settings, policy: PolicyState): Settings {
  return {
    ...settings,
    ...policy.settings,
    masterPasswordAutoLock: limitAutoLock(settings.masterPasswordAutoLock, policy.maxAutoLockMinutes)
  }
}

/**
 * Settings to save after the user changed something. `changed` comes from the user interface, which works with the
 * settings in effect: values that the policy sets are not written over the user's own, so these are
 * back as soon as the policy no longer applies.
 */
export function withoutPolicyValues(changed: Settings, own: Settings, policy: PolicyState): Settings {
  const result = { ...changed }
  const keep = <K extends keyof Settings>(key: K): void => {
    result[key] = own[key]
  }
  for (const key of POLICY_SETTINGS) if (isManagedSetting(policy, key)) keep(key)
  if (changed.masterPasswordAutoLock === applyPolicy(own, policy).masterPasswordAutoLock) keep('masterPasswordAutoLock')
  return result
}

/** Whether a terminal is logged: a fixed value also applies to sessions with their own setting */
export function sessionLogMode<T extends string>(policy: PolicyState, mode: T | undefined): T | undefined {
  return isManagedSetting(policy, 'sessionLog') ? undefined : mode
}
