// Over-the-air packet decoding, used by the RX log and for spotting repeats of our own messages.
import { Reader, fromUtf8, toHex } from './bytes'
import { PayloadType, PayloadTypeName, RouteType, RouteTypeName } from './constants'
import { pathHashCount, pathHashSize } from './path'

export interface DecodedAdvert {
  publicKey: Uint8Array
  timestamp: number
  type: number
  lat?: number
  lon?: number
  name?: string
}

export interface DecodedPacket {
  routeType: number
  payloadType: number
  payloadVersion: number
  transportCodes?: [number, number]
  pathLen: number
  hops: Uint8Array[]
  payload: Uint8Array
  advert?: DecodedAdvert
  /** For GRP_TXT/GRP_DATA: first byte of sha256(channel secret). */
  channelHash?: number
  /** For REQ/RESPONSE/TXT_MSG/PATH: destination and source hashes. */
  destHash?: number
  srcHash?: number
}

export function decodePacket(raw: Uint8Array): DecodedPacket | null {
  try {
    const r = new Reader(raw)
    const header = r.u8()
    const routeType = header & 0x03
    const payloadType = (header >> 2) & 0x0f
    const payloadVersion = header >> 6
    let transportCodes: [number, number] | undefined
    if (routeType === RouteType.TransportFlood || routeType === RouteType.TransportDirect) {
      transportCodes = [r.u16(), r.u16()]
    }
    const pathLen = r.u8()
    const size = pathHashSize(pathLen)
    const count = pathHashCount(pathLen)
    const hops: Uint8Array[] = []
    for (let i = 0; i < count; i++) hops.push(r.bytes(size))
    const payload = r.rest()
    const pkt: DecodedPacket = { routeType, payloadType, payloadVersion, transportCodes, pathLen, hops, payload }

    if (payloadType === PayloadType.Advert && payload.length >= 101) pkt.advert = decodeAdvert(payload)
    if ((payloadType === PayloadType.GrpTxt || payloadType === PayloadType.GrpData) && payload.length > 0) {
      pkt.channelHash = payload[0]
    }
    if (
      [PayloadType.Req, PayloadType.Response, PayloadType.TxtMsg, PayloadType.Path].includes(
        payloadType as 0 | 1 | 2 | 8,
      ) &&
      payload.length >= 2
    ) {
      pkt.destHash = payload[0]
      pkt.srcHash = payload[1]
    }
    return pkt
  } catch {
    return null
  }
}

export function decodeAdvert(payload: Uint8Array): DecodedAdvert {
  const r = new Reader(payload)
  const publicKey = r.bytes(32)
  const timestamp = r.u32()
  r.bytes(64) // signature
  const adv: DecodedAdvert = { publicKey, timestamp, type: 0 }
  if (r.remaining < 1) return adv
  const flags = r.u8()
  adv.type = flags & 0x0f
  if (flags & 0x10 && r.remaining >= 8) {
    adv.lat = r.i32() / 1e6
    adv.lon = r.i32() / 1e6
  }
  if (flags & 0x20) r.u16()
  if (flags & 0x40) r.u16()
  if (flags & 0x80) adv.name = fromUtf8(r.rest()).replace(/\0.*$/, '')
  return adv
}

export function describePacket(p: DecodedPacket): string {
  const parts = [`${RouteTypeName[p.routeType]} ${PayloadTypeName[p.payloadType] ?? `type ${p.payloadType}`}`]
  if (p.hops.length) parts.push(`path ${p.hops.map(toHex).join(',')}`)
  if (p.advert?.name) parts.push(`"${p.advert.name}"`)
  if (p.channelHash !== undefined) parts.push(`ch ${p.channelHash.toString(16).padStart(2, '0')}`)
  if (p.destHash !== undefined) parts.push(`${hex2(p.srcHash!)}→${hex2(p.destHash)}`)
  return parts.join(' · ')
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0')
