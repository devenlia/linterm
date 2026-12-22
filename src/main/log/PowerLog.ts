import type { LogFields } from '@shared/appLog'
import type { Logger } from './AppLog'

export type PowerEvent = 'suspend' | 'resume' | 'lock-screen' | 'unlock-screen'

const TEXT: Record<PowerEvent, string> = {
  suspend: 'The system is going to sleep',
  resume: 'The system resumed',
  'lock-screen': 'The screen was locked',
  'unlock-screen': 'The screen was unlocked'
}
/** The event that ends the state another one started */
const ENDS: Partial<Record<PowerEvent, PowerEvent>> = { resume: 'suspend', 'unlock-screen': 'lock-screen' }
/** Windows reports the same event several times in a row */
const REPEAT_MS = 2000

/**
 * Logs sleep and screen lock with the number of open connections, so that connections which end
 * shortly afterwards can be related to them.
 */
export class PowerLog {
  private readonly last = new Map<PowerEvent, number>()

  constructor(
    private readonly log: Logger,
    private readonly counts: () => { sshCount: number; rdpCount: number },
    private readonly now: () => number = Date.now
  ) {}

  record(event: PowerEvent): void {
    const now = this.now()
    const previous = this.last.get(event)
    this.last.set(event, now)
    if (previous !== undefined && now - previous < REPEAT_MS) return
    const fields: LogFields = { ...this.counts() }
    const start = ENDS[event]
    const since = start && this.last.get(start)
    if (start && since !== undefined) {
      fields.durationMs = now - since
      this.last.delete(start)
    }
    this.log.info(TEXT[event], fields)
  }
}
