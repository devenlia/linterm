/** Keyboard navigation in file lists (pure logic, used by the file browser). */

/** Row index after moving by `delta` rows (from no row: first or last row), within `count` rows. */
export function stepIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1
  if (current < 0) return delta > 0 ? 0 : count - 1
  return Math.min(count - 1, Math.max(0, current + delta))
}

/**
 * Row that type-ahead jumps to, like in common file managers:
 * - typing a name prefix ("con") selects the first entry from the current one on that starts with it;
 * - typing the same letter again ("c", "cc", …) moves on to the next entry with that first letter.
 * Case-insensitive; the search wraps around. Returns -1 when nothing matches.
 */
export function typeAheadIndex(names: readonly string[], query: string, current: number): number {
  const q = query.toLocaleLowerCase()
  if (!q || names.length === 0) return -1
  const repeated = [...q].every((c) => c === q[0])
  const prefix = repeated ? q[0]! : q
  const start = repeated ? current + 1 : Math.max(0, current)
  for (let i = 0; i < names.length; i++) {
    const j = (((start + i) % names.length) + names.length) % names.length
    if (names[j]!.toLocaleLowerCase().startsWith(prefix)) return j
  }
  return -1
}
