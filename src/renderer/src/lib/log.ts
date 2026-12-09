import type { LogFields } from '@shared/appLog'
import { api } from './util'

/**
 * Application log from the window (written by the main process). The message is a fixed text;
 * variable values go into `data`. Never pass passwords, tokens or terminal content.
 */
export function logger(scope: string) {
  const write = (level: 'error' | 'warn' | 'info' | 'debug') => (msg: string, data?: LogFields) => api.appLog.write(level, scope, msg, data)
  return { error: write('error'), warn: write('warn'), info: write('info'), debug: write('debug') }
}
