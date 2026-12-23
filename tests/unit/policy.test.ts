import { describe, expect, it } from 'vitest'
import { IPC } from '@shared/api'
import { applyPolicy, isManagedSetting, NO_POLICY, sessionLogMode, withoutPolicyValues, type PolicyState } from '@shared/policy'
import { DEFAULT_SETTINGS } from '@shared/types'
import { allowAll, fixedPolicy, isChannelBlocked } from '../../src/main/policy'

const own = { ...DEFAULT_SETTINGS, sessionLog: false, masterPasswordAutoLock: 0, sharedSources: [{ id: 'mine', path: '/mnt/mine.json', name: '' }] }
const team = [{ id: 'team', path: '/mnt/team.json', name: 'Team', trusted: true }]
const policy: PolicyState = { blocked: ['actions'], settings: { sessionLog: true, sharedSources: team }, maxAutoLockMinutes: 15 }

describe('settings in effect', () => {
  it('are those of the user without restrictions', () => {
    expect(applyPolicy(own, NO_POLICY)).toEqual(own)
  })

  it('take the fixed values and the limit of the policy', () => {
    const s = applyPolicy(own, policy)
    expect(s).toMatchObject({ sessionLog: true, sharedSources: team, masterPasswordAutoLock: 15 })
    expect(applyPolicy({ ...own, masterPasswordAutoLock: 5 }, policy).masterPasswordAutoLock).toBe(5)
    expect(applyPolicy({ ...own, masterPasswordAutoLock: 60 }, policy).masterPasswordAutoLock).toBe(15)
  })
})

describe('saving settings', () => {
  it('keeps the own values of the user behind the values of the policy', () => {
    const changed = { ...applyPolicy(own, policy), theme: 'dark' as const }
    const saved = withoutPolicyValues(changed, own, policy)
    expect(saved).toEqual({ ...own, theme: 'dark' })
  })

  it('does not accept a changed value for a setting of the policy', () => {
    const changed = { ...applyPolicy(own, policy), sessionLog: false, sharedSources: [] }
    expect(withoutPolicyValues(changed, own, policy)).toEqual(own)
  })

  it('saves a shorter auto-lock of the user', () => {
    const changed = { ...applyPolicy(own, policy), masterPasswordAutoLock: 5 }
    expect(withoutPolicyValues(changed, own, policy).masterPasswordAutoLock).toBe(5)
  })
})

describe('session log', () => {
  it('ignores the setting of a session only when the policy sets a value', () => {
    expect(sessionLogMode(policy, 'off')).toBeUndefined()
    expect(sessionLogMode(NO_POLICY, 'off')).toBe('off')
    expect(isManagedSetting(policy, 'sessionLog')).toBe(true)
    expect(isManagedSetting(policy, 'theme')).toBe(false)
  })
})

describe('requests of the user interface', () => {
  it('are all allowed without restrictions', () => {
    expect(Object.values(IPC).filter((c) => isChannelBlocked(allowAll, c))).toEqual([])
  })

  it('are refused only for the function that is turned off', () => {
    const p = fixedPolicy(policy)
    expect(isChannelBlocked(p, IPC.actionsRun)).toBe(true)
    expect(isChannelBlocked(p, IPC.actionsRunRemoting)).toBe(true)
    expect(isChannelBlocked(p, IPC.sftpUpload)).toBe(false)
    expect(isChannelBlocked(p, IPC.sshConnect)).toBe(false)
    const offline = fixedPolicy({ ...NO_POLICY, blocked: ['connections'] })
    for (const c of [IPC.sshConnect, IPC.rdpPrepare, IPC.vncConnect, IPC.streamOpen]) expect(isChannelBlocked(offline, c)).toBe(true)
  })
})
