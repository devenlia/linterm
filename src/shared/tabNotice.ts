/** Why the connection of a tab is not established, and what the user can do. Replaces itself on every further attempt. */
export interface TabNotice {
  /** failed: could not connect; cancelled: by the user; lost: ended while it was in use */
  kind: 'failed' | 'cancelled' | 'lost'
  /** The header covers a tab without output so far; otherwise a bar below the output, which stays visible */
  place: 'header' | 'bar'
  /** Empty when nothing is known beyond the kind */
  text: string
  tips: readonly string[]
  /** Failed attempts since the connection was established last */
  attempts: number
  /** Time of the last attempt or of the end of the connection */
  at: number
  /** A new attempt is running */
  retrying: boolean
}

export type NoticeEvent = Pick<TabNotice, 'kind' | 'place' | 'text'> & { tips?: readonly string[] }

export function nextNotice(previous: TabNotice | undefined, { kind, place, text, tips = [] }: NoticeEvent, now: number): TabNotice {
  const attempts = kind === 'lost' ? 0 : (previous?.attempts ?? 0) + (kind === 'failed' ? 1 : 0)
  return { kind, place, text, tips, attempts, at: now, retrying: false }
}
