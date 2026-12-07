import type { RdpTokenFormat, SessionConfig, Settings } from './types'

/** Token format for connecting to a session, or null if no two-factor token is requested. */
export function rdpTokenFormatFor(
  config: Pick<SessionConfig, 'protocol' | 'rdpServerLogon' | 'rdpToken' | 'rdpTokenFormat'>,
  settings: Pick<Settings, 'rdpToken' | 'rdpTokenFormat'>
): RdpTokenFormat | null {
  // On the logon screen of the server, the user enters the token there
  if (config.protocol !== 'rdp' || config.rdpServerLogon === true) return null
  const enabled = config.rdpToken === 'on' || (config.rdpToken !== 'off' && settings.rdpToken)
  if (!enabled) return null
  return config.rdpTokenFormat ?? settings.rdpTokenFormat
}

/** Removes whitespace: authenticator apps often show tokens in groups, e.g. "123 456". */
export function normalizeRdpToken(token: string): string {
  return token.replace(/\s+/g, '')
}

/** Adds the token to the username or password as the format says. */
export function applyRdpToken(
  credentials: { username: string; password: string },
  token: string,
  format: RdpTokenFormat
): { username: string; password: string } {
  const add = (value: string): string => (format.position === 'start' ? `${token}${format.separator}${value}` : `${value}${format.separator}${token}`)
  return format.target === 'username' ? { ...credentials, username: add(credentials.username) } : { ...credentials, password: add(credentials.password) }
}
