import net from 'node:net'
import { t } from '@shared/i18n'
import { connectTimedOut, ConnectionError, hostNotFound, notReachable } from './connectionError'

const CONNECT_TIMEOUT_MS = 15_000

export interface ConnectionTarget {
  protocol: 'ssh' | 'rdp' | 'vnc' | 'telnet'
  host: string
  port: number
}

/**
 * Opens the network connection to a target in another way than directly, e.g. through a gateway. The
 * socket must be connected. An error is shown to the user with its message.
 */
export type OpenSocket = (target: ConnectionTarget, signal: AbortSignal) => Promise<net.Socket>

/** Network connection for Telnet and VNC; fails with a message for the user */
export function connectTcp(target: ConnectionTarget, signal: AbortSignal, openSocket?: OpenSocket, timeoutMs = CONNECT_TIMEOUT_MS): Promise<net.Socket> {
  const { host, port } = target
  if (openSocket) return openSocket(target, signal)
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error(t('Cancelled')))
    const socket = net.connect({ host, port })
    const fail = (error: Error): void => {
      cleanup()
      socket.on('error', () => undefined) // errors after giving up are of no interest
      socket.destroy()
      reject(error)
    }
    const onAbort = (): void => fail(new Error(t('Cancelled')))
    const onError = (err: Error): void => fail(describeTcpError(err, host, port))
    const timer = setTimeout(() => fail(connectTimedOut(`${host}:${port}`)), timeoutMs)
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

export function describeTcpError(err: unknown, host: string, port: number): ConnectionError {
  const e = err as NodeJS.ErrnoException
  const where = `${host}:${port}`
  switch (e?.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return hostNotFound(host)
    case 'ECONNREFUSED':
      return new ConnectionError(t('Connection to {where} was refused.', { where }), [t('Verify that the service is running on this port.')])
    case 'ETIMEDOUT':
      return connectTimedOut(where)
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return notReachable(where)
    case 'ECONNRESET':
    case 'EPIPE':
      return new ConnectionError(t('The connection was reset by the server.'))
  }
  return new ConnectionError(e?.message ?? String(err))
}
