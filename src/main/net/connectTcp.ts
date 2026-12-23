import net from 'node:net'
import { t } from '@shared/i18n'

const CONNECT_TIMEOUT_MS = 15_000

/** Network connection for Telnet and VNC; fails with a message for the user */
export function connectTcp(host: string, port: number, signal: AbortSignal, timeoutMs = CONNECT_TIMEOUT_MS): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error(t('Cancelled')))
    const socket = net.connect({ host, port })
    const fail = (message: string): void => {
      cleanup()
      socket.on('error', () => undefined) // errors after giving up are of no interest
      socket.destroy()
      reject(new Error(message))
    }
    const onAbort = (): void => fail(t('Cancelled'))
    const onError = (err: Error): void => fail(describeTcpError(err, host, port))
    const timer = setTimeout(() => fail(t('Timed out connecting to {where}.', { where: `${host}:${port}` })), timeoutMs)
    const cleanup = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      socket.off('error', onError)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    socket.once('error', onError)
    socket.once('connect', () => {
      cleanup()
      resolve(socket)
    })
  })
}

export function describeTcpError(err: unknown, host: string, port: number): string {
  const e = err as NodeJS.ErrnoException
  const where = `${host}:${port}`
  switch (e?.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return t('Host “{host}” was not found.', { host })
    case 'ECONNREFUSED':
      return t('Connection to {where} was refused. Verify that the service is running on this port.', { where })
    case 'ETIMEDOUT':
      return t('Timed out connecting to {where}.', { where })
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return t('{where} is not reachable.', { where })
    case 'ECONNRESET':
    case 'EPIPE':
      return t('The connection was reset by the server.')
  }
  return e?.message ?? String(err)
}
