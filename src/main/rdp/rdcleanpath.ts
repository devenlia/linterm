import { t } from '@shared/i18n'
/**
 * RDCleanPath – das Vermittlungsprotokoll, mit dem IronRDP (im Browser/WebAssembly)
 * über einen Proxy eine RDP-Verbindung aufbaut. Der Proxy (hier: LinTerms
 * Hintergrundprozess) öffnet die TCP-Verbindung, reicht die X.224-Aushandlung
 * durch, übernimmt den TLS-Handshake und tunnelt danach die Daten.
 *
 * ASN.1 (DER, EXPLICIT tagging):
 *   RDCleanPathPdu ::= SEQUENCE {
 *     version           [0] INTEGER,          -- 3390
 *     error             [1] RDCleanPathErr OPTIONAL,
 *     destination       [2] UTF8String OPTIONAL,
 *     proxyAuth         [3] UTF8String OPTIONAL,
 *     serverAuth        [4] UTF8String OPTIONAL,
 *     preconnectionBlob [5] UTF8String OPTIONAL,
 *     x224ConnectionPdu [6] OCTET STRING OPTIONAL,
 *     serverCertChain   [7] SEQUENCE OF OCTET STRING OPTIONAL,
 *     serverAddr        [9] UTF8String OPTIONAL }
 *   RDCleanPathErr ::= SEQUENCE {
 *     errorCode [0] INTEGER, httpStatusCode [1] INTEGER OPTIONAL,
 *     wsaLastError [2] INTEGER OPTIONAL, tlsAlertCode [3] INTEGER OPTIONAL }
 */

export const RDCLEANPATH_VERSION = 3390
export const GENERAL_ERROR = 1
export const NEGOTIATION_ERROR = 2

export interface RDCleanPathRequest {
  version: number
  destination?: string
  proxyAuth?: string
  preconnectionBlob?: string
  x224ConnectionPdu?: Buffer
}

/* ------------------------------------------------------------------ */
/* DER                                                                 */
/* ------------------------------------------------------------------ */

interface Tlv {
  tag: number
  value: Buffer
  /** Gesamtlänge inkl. Kopf */
  size: number
}

/** Liest ein TLV-Element; null, wenn noch nicht genug Daten da sind. */
export function readTlv(buf: Buffer, offset = 0): Tlv | null {
  if (buf.length < offset + 2) return null
  const tag = buf[offset]!
  if ((tag & 0x1f) === 0x1f) throw new Error('Multi-byte tags are not supported')
  let len = buf[offset + 1]!
  let head = 2
  if (len & 0x80) {
    const n = len & 0x7f
    if (n === 0 || n > 4) throw new Error('Invalid DER length')
    if (buf.length < offset + 2 + n) return null
    len = 0
    for (let i = 0; i < n; i++) len = len * 256 + buf[offset + 2 + i]!
    head += n
  }
  if (buf.length < offset + head + len) return null
  return { tag, value: buf.subarray(offset + head, offset + head + len), size: head + len }
}

function children(value: Buffer): Tlv[] {
  const out: Tlv[] = []
  let off = 0
  while (off < value.length) {
    const t = readTlv(value, off)
    if (!t) throw new Error('Truncated DER element')
    out.push(t)
    off += t.size
  }
  return out
}

function encLen(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n = Math.floor(n / 256)
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function tlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encLen(value.length), value])
}

function encInt(n: number): Buffer {
  const bytes: number[] = []
  do {
    bytes.unshift(n & 0xff)
    n = Math.floor(n / 256)
  } while (n > 0)
  if (bytes[0]! & 0x80) bytes.unshift(0) // positiv halten
  return tlv(0x02, Buffer.from(bytes))
}

function decInt(b: Buffer): number {
  let n = 0
  for (const x of b) n = n * 256 + x
  return n
}

/** [n] EXPLICIT */
const ctx = (n: number, inner: Buffer): Buffer => tlv(0xa0 | n, inner)

/**
 * Inhalt eines Kontext-Felds [n] lesen – akzeptiert EXPLICIT (konstruiert, mit innerem Element)
 * und IMPLICIT (primitiv). Liefert das innere Element bzw. den Rohwert.
 */
function ctxValue(t: Tlv): { tag: number; value: Buffer } {
  if (t.tag & 0x20) {
    const inner = readTlv(t.value, 0)
    if (inner && inner.size === t.value.length) return { tag: inner.tag, value: inner.value }
  }
  return { tag: -1, value: t.value }
}

/* ------------------------------------------------------------------ */
/* PDUs                                                                */
/* ------------------------------------------------------------------ */

/** Anfrage des Clients dekodieren. Gibt null zurück, wenn noch Daten fehlen. */
export function decodeRequest(buf: Buffer): { pdu: RDCleanPathRequest; size: number } | null {
  const outer = readTlv(buf, 0)
  if (!outer) return null
  if (outer.tag !== 0x30) throw new Error('Not an RDCleanPath message')
  const pdu: RDCleanPathRequest = { version: 0 }
  for (const field of children(outer.value)) {
    if ((field.tag & 0xc0) !== 0x80) continue // nur Kontext-Tags
    const n = field.tag & 0x1f
    const { value } = ctxValue(field)
    switch (n) {
      case 0:
        pdu.version = decInt(value)
        break
      case 2:
        pdu.destination = value.toString('utf8')
        break
      case 3:
        pdu.proxyAuth = value.toString('utf8')
        break
      case 5:
        pdu.preconnectionBlob = value.toString('utf8')
        break
      case 6:
        pdu.x224ConnectionPdu = Buffer.from(value)
        break
    }
  }
  return { pdu, size: outer.size }
}

/** Antwort nach erfolgreichem Aufbau: X.224-Antwort, Zertifikatskette, Serveradresse. */
export function encodeResponse(x224: Buffer, certChain: Buffer[], serverAddr: string): Buffer {
  const parts = [ctx(0, encInt(RDCLEANPATH_VERSION)), ctx(6, tlv(0x04, x224))]
  if (certChain.length) parts.push(ctx(7, tlv(0x30, Buffer.concat(certChain.map((c) => tlv(0x04, c))))))
  parts.push(ctx(9, tlv(0x0c, Buffer.from(serverAddr, 'utf8'))))
  return tlv(0x30, Buffer.concat(parts))
}

export function encodeError(code: number, details: { httpStatusCode?: number; wsaLastError?: number; tlsAlertCode?: number } = {}): Buffer {
  const err = [ctx(0, encInt(code))]
  if (details.httpStatusCode !== undefined) err.push(ctx(1, encInt(details.httpStatusCode)))
  if (details.wsaLastError !== undefined) err.push(ctx(2, encInt(details.wsaLastError)))
  if (details.tlsAlertCode !== undefined) err.push(ctx(3, encInt(details.tlsAlertCode)))
  return tlv(0x30, Buffer.concat([ctx(0, encInt(RDCLEANPATH_VERSION)), ctx(1, tlv(0x30, Buffer.concat(err)))]))
}

/** Zum Testen und zur Diagnose: Antwort zurücklesen. */
export function decodeResponse(buf: Buffer): { version: number; x224?: Buffer; certChain: Buffer[]; serverAddr?: string; errorCode?: number } {
  const outer = readTlv(buf, 0)
  if (!outer || outer.tag !== 0x30) throw new Error('Not an RDCleanPath message')
  const out: ReturnType<typeof decodeResponse> = { version: 0, certChain: [] }
  for (const field of children(outer.value)) {
    const n = field.tag & 0x1f
    const { value } = ctxValue(field)
    if (n === 0) out.version = decInt(value)
    else if (n === 1) out.errorCode = decInt(ctxValue(children(value)[0]!).value)
    else if (n === 6) out.x224 = Buffer.from(value)
    else if (n === 7) out.certChain = children(value).map((c) => Buffer.from(c.value))
    else if (n === 9) out.serverAddr = value.toString('utf8')
  }
  return out
}

/** Zum Testen: Anfrage kodieren (so wie IronRDP sie schickt). */
export function encodeRequest(req: RDCleanPathRequest): Buffer {
  const parts = [ctx(0, encInt(req.version))]
  if (req.destination !== undefined) parts.push(ctx(2, tlv(0x0c, Buffer.from(req.destination, 'utf8'))))
  if (req.proxyAuth !== undefined) parts.push(ctx(3, tlv(0x0c, Buffer.from(req.proxyAuth, 'utf8'))))
  if (req.preconnectionBlob !== undefined) parts.push(ctx(5, tlv(0x0c, Buffer.from(req.preconnectionBlob, 'utf8'))))
  if (req.x224ConnectionPdu) parts.push(ctx(6, tlv(0x04, req.x224ConnectionPdu)))
  return tlv(0x30, Buffer.concat(parts))
}

/* ------------------------------------------------------------------ */
/* X.224                                                               */
/* ------------------------------------------------------------------ */

/** Länge eines TPKT-Pakets (RFC 1006) oder null, wenn der Kopf noch fehlt. */
export function tpktLength(buf: Buffer): number | null {
  if (buf.length < 4) return null
  if (buf[0] !== 3) throw new Error(t('Unexpected response (not a TPKT packet). The server may not be an RDP server.'))
  return buf.readUInt16BE(2)
}

/**
 * Vom Server gewähltes Sicherheitsprotokoll aus der X.224-Antwort (RDP_NEG_RSP).
 * 0 = klassische RDP-Sicherheit, 1 = TLS, 2 = CredSSP (NLA), 8 = CredSSP erweitert.
 * Bei RDP_NEG_FAILURE: { failure: Code }.
 */
export function selectedProtocol(x224: Buffer): { protocol: number } | { failure: number } {
  // TPKT (4) + LI (1) + CC-TPDU (6) → danach optional RDP_NEG_*
  const off = 11
  if (x224.length < off + 8) return { protocol: 0 }
  const type = x224[off]
  const value = x224.readUInt32LE(off + 4)
  if (type === 0x03) return { failure: value }
  if (type === 0x02) return { protocol: value }
  return { protocol: 0 }
}
