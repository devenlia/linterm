/** Messages of an RDP server for tests (MS-RDPBCGR) */

const u16 = (n: number): Buffer => Buffer.from([n & 0xff, n >> 8])
const u32 = (...values: number[]): Buffer => {
  const b = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => b.writeUInt32LE(v, i * 4))
  return b
}

/** TPKT packet with an MCS Send Data Indication on the I/O channel */
export function sendData(userData: Buffer): Buffer {
  const length = userData.length < 128 ? Buffer.from([userData.length]) : Buffer.from([0x80 | (userData.length >> 8), userData.length & 0xff])
  const body = Buffer.concat([Buffer.from('02f08068000103eb70', 'hex'), length, userData])
  return Buffer.concat([Buffer.from([3, 0, (body.length + 4) >> 8, (body.length + 4) & 0xff]), body])
}

export function shareControl(type: number, body: Buffer): Buffer {
  return sendData(Buffer.concat([u16(body.length + 6), u16(0x10 | type), u16(0x03ea), body]))
}

export function shareData(type: number, body: Buffer): Buffer {
  return shareControl(7, Buffer.concat([u32(0x103ea), Buffer.from([0, 1]), u16(body.length), Buffer.from([type, 0, 0, 0]), body]))
}

export const demandActive = shareControl(1, Buffer.alloc(300, 0x55))

/** Save Session Info PDU with a logon notification, optionally after an auto-reconnect cookie */
export function saveSessionInfo(notification: number, cookie = false): Buffer {
  const fields = Buffer.concat([...(cookie ? [u32(28), Buffer.alloc(28, 0x77)] : []), u32(8, notification, 1)])
  const info = Buffer.concat([u16(6 + fields.length), u32(cookie ? 3 : 2), fields, Buffer.alloc(570)])
  return shareData(0x26, Buffer.concat([u32(3), info]))
}
