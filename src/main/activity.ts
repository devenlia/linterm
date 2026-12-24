import { randomUUID } from 'node:crypto'
import type { Protocol } from '@shared/types'

/**
 * What the user does on other computers, reported to the application that starts LinTerm (see AppInfo).
 * The reports are facts of the main process: they never contain passwords, terminal input or output,
 * file contents or the values of action parameters. LinTerm itself does not use, save or send them.
 */

export interface ActivityTarget {
  protocol: Protocol
  host: string
  port: number
  /** Empty if it is not known, e.g. on the logon screen of a remote desktop */
  username: string
  /** Name of the session; empty for one-off connections */
  session: string
}

export type FileOperation = 'createFolder' | 'rename' | 'delete' | 'permissions'

export type Activity =
  | { kind: 'connected'; connection: string; target: ActivityTarget }
  | { kind: 'disconnected'; connection: string; target: ActivityTarget; durationMs: number; error?: string }
  /** No connection, or the sign-in was refused */
  | { kind: 'connectionFailed'; connection: string; target: ActivityTarget; error: string }
  | {
      kind: 'transfer'
      connection: string
      target: ActivityTarget
      direction: 'upload' | 'download'
      /** Path on the server */
      path: string
      result: 'done' | 'error' | 'cancelled'
      files: number
      bytes: number
      error?: string
    }
  | { kind: 'fileOperation'; connection: string; target: ActivityTarget; operation: FileOperation; paths: string[]; newPath?: string; mode?: number }
  | { kind: 'sudoMode'; connection: string; target: ActivityTarget }
  /** An action started; `actionEnded` follows with the same run */
  | { kind: 'actionStarted'; run: string; target: ActivityTarget; action: string }
  | { kind: 'actionEnded'; run: string; target: ActivityTarget; action: string; exitCode: number | null }
  | { kind: 'sessionExport'; sessions: number }

export type ActivityListener = (activity: Activity) => void

/** Reports activities and remembers open connections, so that every end has its target and duration */
export class ActivityReporter {
  private readonly open = new Map<string, { target: ActivityTarget; since: number }>()
  /** Running actions by terminal pane; `connection` is missing if an action has its own one */
  private readonly runs = new Map<string, { run: string; target: ActivityTarget; action: string; connection?: string }>()

  constructor(
    private readonly listener: ActivityListener | undefined,
    private readonly onError: (err: unknown) => void
  ) {}

  /** A listener that fails must not disturb the connection */
  report(activity: Activity): void {
    try {
      this.listener?.(activity)
    } catch (err) {
      this.onError(err)
    }
  }

  targetOf(connection: string): ActivityTarget | undefined {
    return this.open.get(connection)?.target
  }

  connected(connection: string, target: ActivityTarget): void {
    this.disconnected(connection)
    this.open.set(connection, { target, since: Date.now() })
    this.report({ kind: 'connected', connection, target })
  }

  /** Can be called for connections that are not open */
  disconnected(connection: string, error?: string): void {
    const entry = this.open.get(connection)
    if (!entry) return
    for (const [pane, run] of this.runs) if (run.connection === connection) this.actionEnded(pane, null)
    this.open.delete(connection)
    this.report({ kind: 'disconnected', connection, target: entry.target, durationMs: Date.now() - entry.since, ...(error ? { error } : {}) })
  }

  failed(connection: string, target: ActivityTarget, error: string): void {
    this.report({ kind: 'connectionFailed', connection, target, error })
  }

  allDisconnected(): void {
    for (const connection of [...this.open.keys()]) this.disconnected(connection)
  }

  actionStarted(pane: string, target: ActivityTarget, action: string, connection?: string): void {
    this.actionEnded(pane, null)
    const run = randomUUID()
    this.runs.set(pane, { run, target, action, connection })
    this.report({ kind: 'actionStarted', run, target, action })
  }

  /** Can be called for panes without an action. `null`: the action was stopped or its end is not known. */
  actionEnded(pane: string, exitCode: number | null): void {
    const started = this.runs.get(pane)
    if (!started) return
    this.runs.delete(pane)
    const { run, target, action } = started
    this.report({ kind: 'actionEnded', run, target, action, exitCode })
  }
}
