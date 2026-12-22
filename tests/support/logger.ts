import type { LogFields, LogLevel } from '@shared/appLog'
import type { Logger } from '../../src/main/log/AppLog'

/** Logger that keeps its entries, to check what is logged */
export function recordingLogger(): { log: Logger; entries: { level: LogLevel; msg: string; data?: LogFields }[] } {
  const entries: { level: LogLevel; msg: string; data?: LogFields }[] = []
  const write = (level: LogLevel) => (msg: string, data?: LogFields): void => void entries.push({ level, msg, data })
  return { log: { error: write('error'), warn: write('warn'), info: write('info'), debug: write('debug') }, entries }
}
