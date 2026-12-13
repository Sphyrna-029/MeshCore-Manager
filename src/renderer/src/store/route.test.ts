import { describe, expect, it } from 'vitest'
import { AdvType, PayloadType, RouteType } from '@/lib/meshcore/constants'
import type { DecodedPacket } from '@/lib/meshcore/packet'
import type { RouteNode } from '@/lib/routes'
import type { RxLogItem } from './mesh'
import { packetTrace, trafficKind, type routeContext } from './route'

const node = (key: string, name: string, type: number, lat: number | null = null, lon: number | null = null): RouteNode => ({ key, name, type, lat, lon })
const self = node('self', 'Me (you)', AdvType.Chat, -36.85, 174.76)
const ctx: ReturnType<typeof routeContext> = {
  nodes: [
    node('a1aa', 'Alice', AdvType.Chat, -36.87, 174.78),
    node('b0bb', 'Bob', AdvType.Chat, -36.9, 174.82),
    node('3aaa', 'Ridge', AdvType.Repeater, -36.91, 174.69),
    node('7caa', 'Harbour', AdvType.Repeater, -36.84, 174.81),
  ],
  self,
  snrFloor: -7.5,
  selfKey: 'd4dd',
  selfName: 'Me',
}
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)))

function item(packet: Partial<DecodedPacket>, extra: Partial<RxLogItem> = {}): RxLogItem {
  const p: DecodedPacket = { routeType: RouteType.Flood, payloadType: PayloadType.Ack, payloadVersion: 0, pathLen: 0, hops: [], payload: new Uint8Array(), ...packet }
  return { id: 1, at: 0, snr: 5, rssi: -80, raw: new Uint8Array(), packet: p, ...extra }
}

describe('live traffic', () => {
  it('groups packet types into three colours', () => {
    expect(trafficKind(PayloadType.GrpTxt)).toBe('message')
    expect(trafficKind(PayloadType.TxtMsg)).toBe('message')
    expect(trafficKind(PayloadType.Advert)).toBe('advert')
    expect(trafficKind(PayloadType.Ack)).toBe('other')
  })

  it('draws a flooded advert from its sender through each relay to you', () => {
    const t = packetTrace(
      item({ payloadType: PayloadType.Advert, hops: [bytes('7c'), bytes('3a')], advert: { publicKey: bytes('b0bb'), timestamp: 0, type: AdvType.Chat } }),
      ctx,
    )!
    expect(t.from).toBe('Bob')
    expect(t.kind).toBe('advert')
    expect(t.path!.stops.map((s) => s.node?.name)).toEqual(['Bob', 'Harbour', 'Ridge', 'Me (you)'])
    expect(t.path!.stops[3].snr).toBe(5)
  })

  it('places an advert from a stranger where the advert says it is', () => {
    const t = packetTrace(
      item({ payloadType: PayloadType.Advert, advert: { publicKey: bytes('c4cc'), timestamp: 0, type: AdvType.Chat, lat: -36.88, lon: 174.74, name: 'Carol' } }),
      ctx,
    )!
    expect(t.path!.stops[0].node).toMatchObject({ name: 'Carol', lat: -36.88, lon: 174.74 })
  })

  it('names a channel message after the sender the app decrypted', () => {
    const t = packetTrace(item({ payloadType: PayloadType.GrpTxt, hops: [bytes('3a')] }, { sender: 'Alice', channel: 'Public' }), ctx)!
    expect(t.from).toBe('Alice')
    expect(t.path!.stops[0].node?.key).toBe('a1aa')
  })

  it('matches a channel sender by the name it advertises, and shows your nickname', () => {
    const nicknamed = { ...ctx, nodes: ctx.nodes.map((n) => (n.key === 'a1aa' ? { ...n, name: 'Mum', radioName: 'Alice' } : n)) }
    const t = packetTrace(item({ payloadType: PayloadType.GrpTxt, hops: [bytes('3a')] }, { sender: 'Alice', channel: 'Public' }), nicknamed)!
    expect(t.from).toBe('Mum')
    expect(t.path!.stops[0].node?.key).toBe('a1aa')
  })

  it('lists, but does not draw, a packet on a stored route', () => {
    const t = packetTrace(item({ payloadType: PayloadType.TxtMsg, routeType: RouteType.Direct, hops: [bytes('7c')], srcHash: 0xb0, destHash: 0xe7 }), ctx)!
    expect(t.flood).toBe(false)
    expect(t.path).toBeNull()
    expect(t.from).toBe('Bob')
    expect(t.ahead).toEqual(['Harbour'])
  })

  it('leaves the sender blank when the packet does not say', () => {
    const t = packetTrace(item({ hops: [bytes('7c')] }), ctx)!
    expect(t.from).toBeNull()
    expect(t.path!.stops[0].node).toBeNull()
    expect(t.path!.stops.map((s) => s.node?.name ?? null)).toEqual([null, 'Harbour', 'Me (you)'])
  })
})
