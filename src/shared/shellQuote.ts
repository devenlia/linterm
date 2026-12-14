/** Quotes a value as one word for a POSIX shell (single quotes; `'` becomes `'\''`). */
export function posixQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}
