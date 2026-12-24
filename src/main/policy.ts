import { IPC } from '@shared/api'
import { NO_POLICY, type PolicyFeature, type PolicyState } from '@shared/policy'

/** Where restrictions come from. They can change while the application is running. */
export interface Policy {
  state(): PolicyState
  onChange(listener: () => void): void
}

/** Restrictions that do not change while the application is running */
export function fixedPolicy(state: PolicyState): Policy {
  return { state: () => state, onChange: () => undefined }
}

/** Without a source for restrictions, everything is allowed */
export const allowAll = fixedPolicy(NO_POLICY)

/**
 * Requests of the user interface that are refused while a function is turned off. The remaining
 * places where a function can be used without one of these requests check the policy themselves.
 */
const CHANNELS: Record<PolicyFeature, readonly string[]> = {
  savedPasswords: [IPC.secretsSet, IPC.vaultSetup, IPC.agentSavePassphrase, IPC.actionsSaveSecret],
  actions: [IPC.actionsRun, IPC.actionsRunRemoting, IPC.actionsDesktopFiles, IPC.actionsPrepareSecrets],
  fileTransfer: [
    IPC.sftpUpload,
    IPC.sftpDownload,
    IPC.sftpSync,
    IPC.sftpResume,
    IPC.sftpEditLocally,
    IPC.rdpSaveBegin,
    IPC.rdpSaveCreate,
    IPC.rdpSaveWrite
  ],
  sudoMode: [IPC.sftpSudoEnable],
  sessionExport: [IPC.sessionsExport],
  connections: [IPC.sshConnect, IPC.rdpPrepare, IPC.vncConnect, IPC.streamOpen]
}

const featureOf = new Map<string, PolicyFeature>(
  Object.entries(CHANNELS).flatMap(([feature, channels]) => channels.map((c) => [c, feature as PolicyFeature] as const))
)

export function isBlocked(policy: Policy, feature: PolicyFeature): boolean {
  return policy.state().blocked.includes(feature)
}

export function isChannelBlocked(policy: Policy, channel: string): boolean {
  const feature = featureOf.get(channel)
  return feature !== undefined && isBlocked(policy, feature)
}
