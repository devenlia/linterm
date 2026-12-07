import { t } from './i18n'

/**
 * Readable messages for login errors that a Windows server reports during network level authentication
 * (CredSSP). IronRDP passes them on as text with the NTSTATUS name and code, e.g.
 * "CredSSP server returned an error status; status is STATUS_LOGON_TYPE_NOT_GRANTED [0xc000015b]".
 */

interface LogonStatus {
  name: string
  message: () => string
  /** The password is wrong or no longer valid: forget a stored password and ask again next time */
  auth: boolean
}

const wrongCredentials = (): string => t('Login failed. Check the username, domain and password.')

const STATUSES: Record<number, LogonStatus> = {
  0xc0000064: { name: 'STATUS_NO_SUCH_USER', message: wrongCredentials, auth: true },
  0xc000006a: { name: 'STATUS_WRONG_PASSWORD', message: wrongCredentials, auth: true },
  0xc000006d: { name: 'STATUS_LOGON_FAILURE', message: wrongCredentials, auth: true },
  0xc000006e: {
    name: 'STATUS_ACCOUNT_RESTRICTION',
    message: () => t('An account restriction prevents the login, for example a policy that does not allow empty passwords for logins over the network.'),
    auth: false
  },
  0xc000006f: { name: 'STATUS_INVALID_LOGON_HOURS', message: () => t('The account is not permitted to log in at this time.'), auth: false },
  0xc0000070: { name: 'STATUS_INVALID_WORKSTATION', message: () => t('The account is not permitted to log in from this computer.'), auth: false },
  0xc0000071: { name: 'STATUS_PASSWORD_EXPIRED', message: () => t('The password of the account has expired. Change the password, then connect again.'), auth: true },
  0xc0000072: { name: 'STATUS_ACCOUNT_DISABLED', message: () => t('The account is disabled. Contact the administrator of the server or domain.'), auth: false },
  0xc000015b: {
    name: 'STATUS_LOGON_TYPE_NOT_GRANTED',
    message: () =>
      t(
        'The server accepted the credentials, but the account is not permitted to log in this way. Verify that the account may log in via Remote Desktop Services and access the server over the network, for example as a member of the “Remote Desktop Users” group. Software or policies for two-factor authentication can also deny the login.'
      ),
    auth: false
  },
  0xc0000193: { name: 'STATUS_ACCOUNT_EXPIRED', message: () => t('The account has expired. Contact the administrator of the server or domain.'), auth: false },
  0xc0000224: {
    name: 'STATUS_PASSWORD_MUST_CHANGE',
    message: () => t('The password of the account must be changed before the next login. Change the password, then connect again.'),
    auth: true
  },
  0xc0000234: {
    name: 'STATUS_ACCOUNT_LOCKED_OUT',
    message: () => t('The account is locked, for example after too many failed logins. Try again later or contact the administrator.'),
    auth: false
  },
  0xc00002fa: {
    name: 'STATUS_SMARTCARD_LOGON_REQUIRED',
    message: () => t('The account requires a login with a smart card. LinTerm does not support smart card logins.'),
    auth: false
  },
  0xc0000413: {
    name: 'STATUS_AUTHENTICATION_FIREWALL_FAILED',
    message: () => t('An authentication policy of the domain does not permit this account to log in to this server.'),
    auth: false
  },
  0xc0000418: {
    name: 'STATUS_NTLM_BLOCKED',
    message: () => t('The server or domain does not permit NTLM authentication, which LinTerm uses for the RDP login.'),
    auth: false
  }
}

/** Message for an NTSTATUS login error in an IronRDP error text; null if the text contains none. */
export function rdpLogonError(text: string): { message: string; auth: boolean } | null {
  if (!/status/i.test(text)) return null
  const code = /\b0x(c[0-9a-f]{7})\b/i.exec(text)?.[1]
  const name = /\b(STATUS_[A-Z0-9_]+)\b/.exec(text)?.[1]
  const known = code !== undefined ? STATUSES[parseInt(code, 16)] : Object.values(STATUSES).find((s) => s.name === name)
  if (known) return { message: known.message(), auth: known.auth }
  if (!name && code === undefined) return null
  const status = [name, code !== undefined ? `0x${code.toLowerCase()}` : undefined].filter(Boolean).join(', ')
  return { message: t('The server refused the login ({status}).', { status }), auth: false }
}
