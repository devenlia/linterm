/**
 * Splits a command into the program and its arguments. The command is started without a shell, so nothing is expanded:
 * variables, pipes and wildcards are passed on as they are. Quotes keep spaces together; inside double quotes and
 * outside of quotes, a backslash is only special in front of a quote or a space, so that Windows paths need no escaping.
 */
export function splitCommand(line: string): { ok: true; argv: string[] } | { ok: false; error: 'empty' | 'quote' } {
  const argv: string[] = []
  let current: string | null = null
  let quote: '"' | "'" | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    const next = line[i + 1]
    if (quote === "'") {
      if (c === "'") quote = null
      else current += c
    } else if (c === '\\' && (next === '"' || (!quote && (next === "'" || next === ' ')))) {
      current = (current ?? '') + next
      i++
    } else if (quote === '"') {
      if (c === '"') quote = null
      else current += c
    } else if (c === '"' || c === "'") {
      quote = c
      current ??= ''
    } else if (/\s/.test(c)) {
      if (current !== null) argv.push(current)
      current = null
    } else current = (current ?? '') + c
  }
  if (quote) return { ok: false, error: 'quote' }
  if (current !== null) argv.push(current)
  return argv[0] ? { ok: true, argv } : { ok: false, error: 'empty' }
}
