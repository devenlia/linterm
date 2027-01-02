import { describe, expect, it } from 'vitest'
import { ActivationFilter, type EarlySessionInfo } from '../../src/main/rdp/activationFilter'
import { demandActive, saveSessionInfo, sendData, shareData } from '../support/rdpPdus'

const SESSION_CONTINUE = 0xfffffffe
// CredSSP (short and long form), early authorization result, MCS Connect Response, licensing message
const signIn = [
  Buffer.from('3003a00100', 'hex'),
  Buffer.concat([Buffer.from('30820100', 'hex'), Buffer.alloc(256, 3)]),
  Buffer.alloc(4),
  Buffer.from('0300000902f0807f66', 'hex'),
  sendData(Buffer.from('80000000ff031000070000000200000004000000', 'hex'))
]

function run(chunks: Buffer[]): { out: Buffer; removed: EarlySessionInfo[]; filter: ActivationFilter } {
  const removed: EarlySessionInfo[] = []
  const filter = new ActivationFilter((info) => removed.push(info))
  return { out: Buffer.concat(chunks.map((c) => filter.push(c))), removed, filter }
}

describe('RDP messages before the Demand Active PDU', () => {
  it('leaves out Save Session Info and keeps everything else', () => {
    const { out, removed } = run([...signIn, saveSessionInfo(SESSION_CONTINUE), saveSessionInfo(0xfffffffa, true), demandActive])
    expect(out).toEqual(Buffer.concat([...signIn, demandActive]))
    expect(removed).toEqual([
      { infoType: 3, notificationType: SESSION_CONTINUE },
      { infoType: 3, notificationType: 0xfffffffa }
    ])
  })

  it('works wherever the data is split', () => {
    const stream = Buffer.concat([...signIn, saveSessionInfo(SESSION_CONTINUE), demandActive, Buffer.from('later')])
    const expected = Buffer.concat([...signIn, demandActive, Buffer.from('later')])
    expect(run([...stream].map((b) => Buffer.from([b]))).out).toEqual(expected)
    expect(run([stream]).out).toEqual(expected)
  })

  it('passes other messages on, also those that report an error', () => {
    const errorInfo = shareData(0x2f, Buffer.from([0x1a, 0, 0, 0]))
    const { out, removed } = run([errorInfo, demandActive])
    expect(out).toEqual(Buffer.concat([errorInfo, demandActive]))
    expect(removed).toEqual([])
  })

  it('does not change anything after the Demand Active PDU', () => {
    const later = saveSessionInfo(SESSION_CONTINUE)
    expect(run([demandActive, later]).out).toEqual(Buffer.concat([demandActive, later]))
  })

  it('passes unknown, damaged and incomplete data on', () => {
    const unknown = Buffer.from('ECHO: hello')
    expect(run([unknown, saveSessionInfo(1)]).out).toEqual(Buffer.concat([unknown, saveSessionInfo(1)]))
    for (const bad of ['03000002', '3085ffffffffff', '3084ffffffff', '30800000']) expect(run([Buffer.from(bad, 'hex')]).out.toString('hex')).toBe(bad)
    // Truncated PDUs in complete packets, e.g. a cookie length beyond the end
    const full = saveSessionInfo(SESSION_CONTINUE, true)
    for (let n = 0; n < 60; n++) expect(() => run([sendData(full.subarray(15, 15 + n))])).not.toThrow()
    const { out, filter } = run([demandActive.subarray(0, 50)])
    expect(out.length).toBe(0)
    expect(filter.flush()).toEqual(demandActive.subarray(0, 50))
  })
})
