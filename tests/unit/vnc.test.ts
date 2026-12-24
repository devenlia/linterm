import { afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { VncProxy, type VncTarget } from '../../src/main/vnc/VncProxy'
import { vncChallengeResponse } from '../../src/main/vnc/vncAuth'
import { startFakeVnc, type FakeVnc, type FakeVncOptions } from '../support/fakeVnc'

describe('VNC password', () => {
  it('matches a known answer and uses eight characters only', () => {
    // DES of 16 zero bytes with an empty password (key of zeros)
    expect(vncChallengeResponse('', Buffer.alloc(16)).toString('hex')).toBe('8ca64de9c1b123a7'.repeat(2))
    expect(vncChallengeResponse('12345678', Buffer.alloc(16))).toEqual(vncChallengeResponse('123456789', Buffer.alloc(16)))
  })
})

describe('VncProxy', () => {
  const proxy = new VncProxy()
  let server: FakeVnc | null = null
  afterEach(async () => {
    proxy.stop()
    await server?.close()
    server = null
  })

  const setup = async (o: FakeVncOptions): Promise<{ target: VncTarget; login: ReturnType<typeof vi.fn<VncTarget['login']>> }> => {
    server = await startFakeVnc(o)
    const login = vi.fn<VncTarget['login']>(async () => ({ username: 'alice', password: 'secret' }))
    return { login, target: { connId: 'c1', host: '127.0.0.1', port: server.port, preferAccount: false, login } }
  }

  /** Does what noVNC does at the start and returns the size and name of the screen */
  const view = async (url: string): Promise<string> => {
    const ws = new WebSocket(url)
    let buf = Buffer.alloc(0)
    ws.on('message', (d: Buffer) => (buf = Buffer.concat([buf, d])))
    const read = async (n: number): Promise<Buffer> => {
      await expect.poll(() => buf.length).toBeGreaterThanOrEqual(n)
      const out = buf.subarray(0, n)
      buf = buf.subarray(n)
      return out
    }
    expect((await read(12)).toString()).toBe('RFB 003.008\n')
    ws.send('RFB 003.008\n')
    expect([...(await read(2))]).toEqual([1, 1])
    ws.send(Buffer.from([1]))
    expect((await read(4)).readUInt32BE(0)).toBe(0)
    ws.send(Buffer.from([1]))
    const init = await read(24)
    return `${init.readUInt16BE(0)}x${init.readUInt16BE(2)} ${(await read(init.readUInt32BE(20))).toString()}`
  }

  it.each([
    ['3.8 with a password', { types: [2] }, 'password'],
    ['3.7 with a password', { version: '003.007', types: [16, 2] }, 'password'],
    ['3.8 with a macOS account', { version: '003.889', types: [30, 33] }, 'account']
  ] as const)('signs in: %s', async (_name, o, kind) => {
    const { target, login } = await setup({ ...o, types: [...o.types] })
    expect(await view(await proxy.connect(target))).toBe('640x400 Test desktop')
    expect(login.mock.calls).toEqual([[kind, false]])
    expect(server!.failedLogins()).toBe(0)
  })

  it('signs in: 3.3 with an assigned password login', async () => {
    const { target } = await setup({ version: '003.003', types: [2] })
    // The server decides about the login, so the first connection only finds out
    expect(await view(await proxy.connect(target))).toBe('640x400 Test desktop')
  })

  it('reports the end of the connection once', async () => {
    const { target } = await setup({ types: [2] })
    const onClose = vi.fn()
    await view(await proxy.connect({ ...target, onClose }))
    expect(onClose).not.toHaveBeenCalled()
    proxy.close(target.connId)
    await expect.poll(() => onClose.mock.calls.length).toBe(1)
  })

  it('asks for nothing if the server needs no login', async () => {
    const { target, login } = await setup({ types: [1, 2] })
    expect(await view(await proxy.connect(target))).toBe('640x400 Test desktop')
    expect(login).not.toHaveBeenCalled()
  })

  it('uses the account if the session has a username', async () => {
    const { target, login } = await setup({ types: [2, 30] })
    await proxy.connect({ ...target, preferAccount: true })
    expect(login.mock.calls).toEqual([['account', false]])
  })

  it('asks again after a wrong password, with the same kind of login', async () => {
    for (const [types, kind] of [
      [[2], 'password'],
      [[30], 'account']
    ] as const) {
      const { target, login } = await setup({ types: [...types] })
      // An empty username would be a macOS login as well
      login.mockResolvedValueOnce({ username: '', password: 'wrong' })
      await proxy.connect(target)
      expect(login.mock.calls).toEqual([
        [kind, false],
        [kind, true]
      ])
      expect(server!.failedLogins()).toBe(1)
      await server!.close()
    }
  })

  it('stops when the user cancels, or the tab is closed while connecting', async () => {
    const { target, login } = await setup({ types: [2] })
    login.mockResolvedValueOnce(null)
    await expect(proxy.connect(target)).rejects.toThrow('Cancelled')
    login.mockImplementationOnce(async () => {
      proxy.close('c1')
      return { username: '', password: 'secret' }
    })
    await expect(proxy.connect(target)).rejects.toThrow('Cancelled')
  })

  it('shows why the server refuses, without control characters', async () => {
    const { target } = await setup({ refuse: 'Too many\u001b[31m failures' })
    await expect(proxy.connect(target)).rejects.toThrow('The server refused the connection: Too many [31m failures')
  })

  it('names login methods that are not supported', async () => {
    const { target } = await setup({ types: [19, 18] })
    await expect(proxy.connect(target)).rejects.toThrow('not supported (19, 18)')
  })

  it('accepts an address once, and only with a valid ticket', async () => {
    const { target } = await setup({ types: [1] })
    const url = await proxy.connect(target)
    const rejected = (u: string): Promise<boolean> =>
      new Promise((resolve) => {
        const ws = new WebSocket(u)
        ws.on('open', () => resolve(false))
        ws.on('error', () => resolve(true))
      })
    expect(await rejected(url.replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toBe(true)
    await view(url)
    expect(await rejected(url)).toBe(true)
  })

  it('ends the viewer together with the server', async () => {
    const { target } = await setup({ types: [1] })
    const ws = new WebSocket(await proxy.connect(target))
    const closed = new Promise<void>((r) => ws.on('close', () => r()))
    await new Promise<void>((r) => ws.on('open', () => r()))
    server!.dropConnections()
    await closed
  })
})
