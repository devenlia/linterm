/**
 * How many toolbar buttons fit next to each other in `available` pixels.
 * When not all of them fit, room for one "more" button is kept, which opens a menu with the rest.
 */
export function fitToolbar(available: number, count: number, slot: number): number {
  if (count <= 0 || slot <= 0) return 0
  if (available >= count * slot) return count
  return Math.max(0, Math.min(count - 1, Math.floor(available / slot) - 1))
}
