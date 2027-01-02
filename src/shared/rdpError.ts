import { t } from './i18n'
import { rdpLogonError } from './rdpLogonError'

/**
 * Readable messages for RDP errors and for the reasons a server gives when it ends a session.
 * IronRDP passes on only text. Technical details go to the application logs (see lib/rdp.ts), not into the message.
 */

const ended = (): string => t('RDP session ended.')
const windowsComponent = (): string =>
  t('A Windows component of the remote session failed. Connect again. If the error persists, contact the administrator of the server.')

/** Reasons of the server (Set Error Info PDU, MS-RDPBCGR 2.2.5.1.1) by the description IronRDP gives them; first match wins */
const SERVER_REASONS: [RegExp, () => string][] = [
  [/forced logoff initiated by an administrative tool/i, () => t('An administrator signed the user out of the session.')],
  [/administrative tool on the server in another session/i, () => t('The session was disconnected by an administrator or a program on the server.')],
  [/administrative tool on the server running in the user's session|user logging off/i, ended],
  [/idle session limit timer/i, () => t('The server disconnected the session because the time limit for idle sessions was reached.')],
  [/active session limit timer/i, () => t('The server disconnected the session because the time limit for active sessions was reached.')],
  [/another user connected to the server/i, () => t('Another connection took over the session.')],
  [/ran out of available memory/i, () => t('The server does not have enough memory for the session. Try again later or contact the administrator of the server.')],
  [/server denied the connection/i, () => t('The server denied the connection. Contact the administrator of the server.')],
  [/insufficient access privileges/i, () => t('Access denied. The user is not permitted to log in via Remote Desktop.')],
  [/does not accept saved user credentials/i, () => t('The server does not accept saved credentials. Its policy requires that they are entered for each connection.')],
  [/display driver in the remote session|(DWM|Winlogon|CSRSS) process running|graphics subsystem failed/i, windowsComponent],
  [/busy shutting down/i, () => t('The server is shutting down.')],
  [/busy rebooting/i, () => t('The server is restarting. Connect again when it is available.')],
  [/disconnected because it was locked/i, () => t('The server disconnected the session because it was locked.')],
  [/license server could not be found/i, () => t('The server could not reach a Remote Desktop license server. Contact the administrator of the server.')],
  [/no client access licenses available/i, () => t('No Remote Desktop license is available on the server. Contact the administrator of the server.')],
  [/\[protocol independent licensing error\]/i, () => t('The connection failed because of a problem with the Remote Desktop licensing. Contact the administrator of the server.')],
  [/no available endpoints in the pool/i, () => t('No computer is available for the session at the moment. Try again later or contact the administrator.')],
  [
    /\[protocol independent connection broker error\]/i,
    () => t('The Remote Desktop Connection Broker could not connect the session to a computer. Try again later or contact the administrator.')
  ],
  [
    /\[rdp specific code\]/i,
    () => t('The server ended the connection because of a protocol error. Connect again. If the error persists, the application logs contain technical details.')
  ]
]

/** Message for a reason of the server in a text of IronRDP; null if the text contains none */
export function rdpServerReason(text: string): string | null {
  for (const [pattern, message] of SERVER_REASONS) if (pattern.test(text)) return message()
  const code = /\[unknown error info\] (0x[0-9a-f]{1,8})\b/i.exec(text)?.[1]
  return code ? t('The server ended the session without a known reason (code {code}).', { code }) : null
}

/** Message for the end of a session that did not fail */
export function rdpEndMessage(reason: string): string {
  return rdpServerReason(reason) ?? ended()
}

export interface RdpFailure {
  /** IronErrorKind; -1 if the error does not come from IronRDP */
  kind: number
  /** Error text of IronRDP */
  text: string
  /** Message of LinTerm's RDP proxy for the user */
  proxyMessage?: string
  /** The session was already open */
  connected: boolean
}

/** Message for a failed connection or session; `auth`: the password is wrong or no longer valid */
export function rdpErrorMessage({ kind, text, proxyMessage, connected }: RdpFailure): { message: string; auth: boolean } {
  // Login errors reported by the server (NTSTATUS), e.g. an expired password or a missing right
  const logon = rdpLogonError(text)
  if (logon) return logon
  // Kinds: 0 General, 1 WrongPassword, 2 LogonFailure, 3 AccessDenied, 4 RDCleanPath, 5 ProxyConnect, 6 NegotiationFailure
  switch (kind) {
    case 1:
    case 2:
      return { message: t('Login failed. Check the username, domain and password.'), auth: true }
    case 3:
      return { message: t('Access denied. The user is not permitted to log in via Remote Desktop.'), auth: false }
    case 4:
    case 5:
      return { message: proxyMessage ?? t('Connection to the server failed.'), auth: false }
    case 6:
      return { message: proxyMessage ?? t('Security negotiation failed (TLS/NLA).'), auth: false }
  }
  const known = proxyMessage ?? rdpServerReason(text)
  if (known) return { message: known, auth: false }
  if (/not enough bytes|unexpected eof|connection (reset|closed)|websocket.*clos|broken pipe/i.test(text)) {
    return { message: t('The connection to the server ended unexpectedly.'), auth: false }
  }
  return {
    message: connected
      ? t('The remote desktop session was interrupted by an error. Connect again. If the error persists, the application logs contain technical details.')
      : t(
          'The remote desktop connection could not be established. The server may still be starting or installing updates. Try again later. If the error persists, the application logs contain technical details.'
        ),
    auth: false
  }
}
