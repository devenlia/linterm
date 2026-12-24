import { t } from '@shared/i18n'
import type { Failure } from '@shared/types'

/** Why a connection failed: a short message, and tips that the user can open below it */
export class ConnectionError extends Error {
  constructor(
    message: string,
    readonly tips: readonly string[] = [],
    options?: ErrorOptions
  ) {
    super(message, options)
  }
}

export function failure(err: unknown): Failure {
  const tips = err instanceof ConnectionError ? err.tips : []
  return { ok: false, error: err instanceof Error ? err.message : String(err), ...(tips.length > 0 ? { tips: [...tips] } : {}) }
}

export const hostNotFound = (host: string): ConnectionError =>
  new ConnectionError(t('Host “{host}” was not found.', { host }), [
    t('Check the spelling of the host name.'),
    t('Some names are only known in a specific network. Check whether a VPN connection is required.')
  ])

const networkTips = (): string[] => [
  t('Verify that the address and port are correct and that the server is running.'),
  t('Check the network connection and whether a VPN connection is required.')
]

export const connectTimedOut = (where: string): ConnectionError => new ConnectionError(t('Timed out connecting to {where}.', { where }), networkTips())

export const notReachable = (where: string): ConnectionError => new ConnectionError(t('{where} is not reachable.', { where }), networkTips())

/** Nothing answered at the address */
export const notResponding = (where: string): ConnectionError =>
  new ConnectionError(t('{where} is not responding.', { where }), [
    ...networkTips(),
    t('Some servers temporarily block an IP address after repeated failed logins (for example, fail2ban).')
  ])
