import { describe, expect, it } from 'vitest'
import { ActivityReporter, type Activity, type ActivityTarget } from '../../src/main/activity'

const target: ActivityTarget = { protocol: 'ssh', host: 'web', port: 22, username: 'root', session: 'Web' }

function setup() {
  const seen: Activity[] = []
  return { seen, reporter: new ActivityReporter((a) => seen.push(a), () => undefined) }
}

describe('activities', () => {
  it('have one end for each connection, with its target', () => {
    const { seen, reporter } = setup()
    reporter.disconnected('c1')
    reporter.connected('c1', target)
    expect(reporter.targetOf('c1')).toBe(target)
    reporter.disconnected('c1', 'Lost')
    reporter.disconnected('c1')
    reporter.connected('c2', target)
    reporter.connected('c2', target)
    reporter.allDisconnected()
    expect(seen.map((a) => a.kind)).toEqual(['connected', 'disconnected', 'connected', 'disconnected', 'connected', 'disconnected'])
    expect(seen[1]).toMatchObject({ connection: 'c1', target, error: 'Lost', durationMs: expect.any(Number) as number })
  })

  it('have one end for each action, also when its connection is lost', () => {
    const { seen, reporter } = setup()
    reporter.actionEnded('p1', 0)
    reporter.connected('c1', target)
    reporter.actionStarted('p1', target, 'Update', 'c1')
    reporter.actionEnded('p1', 3)
    reporter.actionEnded('p1', null)
    reporter.actionStarted('p1', target, 'Restart', 'c1')
    reporter.disconnected('c1')
    const actions = seen.flatMap((a) => (a.kind === 'actionStarted' || a.kind === 'actionEnded' ? [a] : []))
    expect(actions).toMatchObject([
      { kind: 'actionStarted', action: 'Update' },
      { kind: 'actionEnded', action: 'Update', exitCode: 3 },
      { kind: 'actionStarted', action: 'Restart' },
      { kind: 'actionEnded', action: 'Restart', exitCode: null }
    ])
    expect(actions[0]!.run).toBe(actions[1]!.run)
    expect(actions[0]!.run).not.toBe(actions[2]!.run)
    expect(seen.at(-1)!.kind).toBe('disconnected')
  })

  it('do not disturb a connection when the listener fails', () => {
    const errors: unknown[] = []
    const reporter = new ActivityReporter(() => {
      throw new Error('Full')
    }, (err) => errors.push(err))
    reporter.connected('c1', target)
    expect(errors).toHaveLength(1)
    expect(() => new ActivityReporter(undefined, () => undefined).connected('c1', target)).not.toThrow()
  })
})
