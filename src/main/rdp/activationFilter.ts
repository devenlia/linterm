/**
 * Removes Save Session Info PDUs that a server sends before its Demand Active PDU.
 *
 * Windows can report the progress of the sign-in this way before the desktop is available, for example while it
 * is still starting. IronRDP ends the connection with an error in this case. Other clients such as FreeRDP process
 * the PDU and keep waiting for the Demand Active PDU. LinTerm does not use the information, so leaving it out is enough.
 *
 * The filter reads the decrypted data of the server up to the first Demand Active PDU and passes everything after it
 * on unchanged. It also stops at data it does not understand: IronRDP then decides what to do with it.
 * Structures: MS-RDPBCGR 2.2.8.1.1.1 (share headers) and 2.2.10.1 (Save Session Info).
 */

/** What a removed PDU reported, for the log. It never contains the user name or the reconnect cookie. */
export interface EarlySessionInfo {
  infoType: number
  /** ErrorNotificationType (TS_LOGON_ERRORS_INFO): an NTSTATUS value or a LOGON_MSG_* value */
  notificationType?: number
}

/** CredSSP messages are far smaller; TPKT packets cannot exceed 64 KiB */
const MAX_MESSAGE = 1024 * 1024

const PDU_TYPE_DEMAND_ACTIVE = 0x1
const PDU_TYPE_DATA = 0x7
const DATA_PDU_SAVE_SESSION_INFO = 0x26
const INFO_TYPE_EXTENDED = 3
const FIELD_AUTO_RECONNECT_COOKIE = 0x1
const FIELD_LOGON_ERRORS = 0x2

export class ActivationFilter {
  private buf: Buffer = Buffer.alloc(0)
  private done = false
  private tpktSeen = false

  constructor(private readonly onRemoved: (info: EarlySessionInfo) => void) {}

  /** Returns the data to pass on. Incomplete messages are held back until the rest arrives. */
  push(data: Buffer): Buffer {
    if (this.done) return data
    this.buf = this.buf.length ? Buffer.concat([this.buf, data]) : data
    const out: Buffer[] = []
    while (!this.done && this.buf.length) {
      const length = this.messageLength()
      if (length === null) break
      if (length === 'unknown') {
        this.done = true
        break
      }
      const message = this.buf.subarray(0, length)
      this.buf = this.buf.subarray(length)
      if (message[0] === 0x03) {
        this.tpktSeen = true
        const userData = sendDataIndication(message)
        const info = userData && saveSessionInfo(userData)
        if (info) {
          this.onRemoved(info)
          continue
        }
        if (userData && shareControlType(userData) === PDU_TYPE_DEMAND_ACTIVE) this.done = true
      }
      out.push(message)
    }
    if (this.done) out.push(this.flush())
    return out.length === 1 ? out[0]! : Buffer.concat(out)
  }

  /** The data held back, when the connection ends */
  flush(): Buffer {
    const rest = this.buf
    this.buf = Buffer.alloc(0)
    return rest
  }

  /** Length of the message at the start of the buffer; null if more data is needed */
  private messageLength(): number | null | 'unknown' {
    const b = this.buf
    let length: number
    if (b[0] === 0x03) {
      // TPKT header: version 3, reserved, length of the whole packet
      if (b.length < 4) return null
      length = b.readUInt16BE(2)
      if (length < 4) return 'unknown'
    } else if (b[0] === 0x30 && !this.tpktSeen) {
      // CredSSP: a DER sequence
      if (b.length < 2) return null
      const first = b[1]!
      if (first < 0x80) length = 2 + first
      else {
        const n = first & 0x7f
        if (n < 1 || n > 4) return 'unknown'
        if (b.length < 2 + n) return null
        length = 2 + n + b.readUIntBE(2, n)
      }
    } else if (b[0] === 0x00 && !this.tpktSeen) {
      // Early User Authorization Result: four zero bytes if the user may sign in
      length = 4
    } else return 'unknown'
    if (length > MAX_MESSAGE) return 'unknown'
    return b.length >= length ? length : null
  }
}

/** User data of an MCS Send Data Indication in a TPKT packet; null for any other packet */
function sendDataIndication(tpkt: Buffer): Buffer | null {
  // TPKT (4), X.224 Data (3), MCS: type (1), initiator (2), channel (2), priority (1), length (1 or 2)
  if (tpkt.length < 14 || tpkt[5] !== 0xf0 || tpkt[7]! >> 2 !== 26) return null
  const long = (tpkt[13]! & 0x80) !== 0
  if (long && tpkt.length < 15) return null
  const length = long ? tpkt.readUInt16BE(13) & 0x3fff : tpkt[13]!
  const start = long ? 15 : 14
  return start + length <= tpkt.length ? tpkt.subarray(start, start + length) : null
}

/** PDU type of a Share Control header; null if the data has none, e.g. a licensing message */
function shareControlType(userData: Buffer): number | null {
  if (userData.length < 6) return null
  const totalLength = userData.readUInt16LE(0)
  const type = userData.readUInt16LE(2)
  if (totalLength < 6 || totalLength > userData.length || (type & 0xfff0) !== 0x10) return null
  return type & 0xf
}

function saveSessionInfo(userData: Buffer): EarlySessionInfo | null {
  // Share Control header (6), share ID (4), padding, stream ID, uncompressed length (2), PDU type,
  // compression, compressed length (2), then the PDU, which starts with the info type
  if (shareControlType(userData) !== PDU_TYPE_DATA || userData.length < 22) return null
  if (userData[14] !== DATA_PDU_SAVE_SESSION_INFO) return null
  const infoType = userData.readUInt32LE(18)
  const notificationType = infoType === INFO_TYPE_EXTENDED && userData[15] === 0 ? logonNotification(userData.subarray(22)) : undefined
  return notificationType === undefined ? { infoType } : { infoType, notificationType }
}

/** ErrorNotificationType in a TS_LOGON_INFO_EXTENDED structure */
function logonNotification(b: Buffer): number | undefined {
  if (b.length < 6) return undefined
  const fields = b.readUInt32LE(2)
  if (!(fields & FIELD_LOGON_ERRORS)) return undefined
  let pos = 6
  if (fields & FIELD_AUTO_RECONNECT_COOKIE) {
    if (b.length < pos + 4) return undefined
    pos += 4 + b.readUInt32LE(pos)
  }
  // cbFieldData (4), ErrorNotificationType (4), ErrorNotificationData (4)
  return b.length >= pos + 8 ? b.readUInt32LE(pos + 4) : undefined
}
