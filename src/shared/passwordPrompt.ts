/**
 * Detection of password prompts in terminal output, used to offer "Send saved password".
 *
 * The detection is a heuristic and never sends anything by itself: any program on the server can
 * print text that looks like a prompt, and the terminal cannot tell whether echo is off. It only
 * decides when the action is offered; the user always triggers the send.
 */

/** Words for "password" in the prompts of sudo, su and PAM (lower case). */
const PASSWORD_WORDS = [
  'password',
  'passwort',
  'kennwort',
  'mot de passe',
  'contraseña',
  'senha',
  'wachtwoord',
  'hasło',
  'heslo',
  'jelszó',
  'lösenord',
  'adgangskode',
  'passord',
  'salasana',
  'parola',
  'пароль',
  '密码',
  '密碼',
  'パスワード',
  '암호',
  '비밀번호'
]

/** Longest prompt line that is still considered a prompt. */
const MAX_PROMPT_LENGTH = 200
/** Output kept per terminal to find the last line. */
const TAIL_LENGTH = 1024

// CSI, OSC (ended by BEL or ST), other escape sequences
// eslint-disable-next-line no-control-regex -- terminal escape sequences consist of control characters
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[ -/]*[0-~]/g

/** Plain text of the line the cursor is on (after the last line break), without escape sequences. */
export function lastLine(output: string): string {
  const text = output.replace(ESCAPES, '')
  const nl = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'))
  return text.slice(nl + 1)
}

/**
 * Whether a line looks like a password prompt, e.g. "[sudo] password for alice: " or "Passwort: ".
 * The login prompt of a nested SSH connection does not count: it belongs to another host.
 */
export function isPasswordPrompt(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed || trimmed.length > MAX_PROMPT_LENGTH) return false
  if (!/[:：]$/.test(trimmed)) return false
  const lower = trimmed.toLowerCase()
  // Login prompt of an SSH client ("alice@example.com's password:"): another host, never offered
  if (/'s password:$/.test(lower)) return false
  return PASSWORD_WORDS.some((w) => lower.includes(w))
}

/**
 * Tracks the output of one terminal and decides whether the saved password may be sent.
 *
 * - Offered only while the last output line looks like a password prompt.
 * - Sent at most once per prompt: after a send, it is offered again when a prompt appears on a new
 *   line (e.g. sudo asks again after an incorrect password) or when the user types something.
 */
export class PasswordPromptTracker {
  private tail = ''
  private sent = false
  private wasActive = false

  /** Adds output; returns the new state when it changed, otherwise null. */
  output(data: string): boolean | null {
    // The line with the answered prompt is finished: a prompt after it is a new one
    if (data.includes('\n')) this.sent = false
    this.tail = (this.tail + data).slice(-TAIL_LENGTH)
    return this.changed()
  }

  /** The user typed something in the terminal. Returns the new state when it changed. */
  input(): boolean | null {
    this.sent = false
    return this.changed()
  }

  /** The saved password was sent. Returns the new state when it changed. */
  markSent(): boolean | null {
    this.sent = true
    return this.changed()
  }

  /** Whether the terminal shows a password prompt that may be answered with the saved password. */
  get active(): boolean {
    return !this.sent && isPasswordPrompt(lastLine(this.tail))
  }

  /** Whether the saved password was already sent to the prompt that the terminal shows. */
  get answered(): boolean {
    return this.sent && isPasswordPrompt(lastLine(this.tail))
  }

  private changed(): boolean | null {
    const now = this.active
    if (now === this.wasActive) return null
    this.wasActive = now
    return now
  }
}
