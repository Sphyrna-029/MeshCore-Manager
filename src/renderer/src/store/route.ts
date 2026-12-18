import { create } from 'zustand'
import { AdvType, OUT_PATH_UNKNOWN, PayloadType, RouteType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { splitPath } from '@/lib/meshcore/path'
import type { Contact, TraceResult } from '@/lib/meshcore/types'
import type { StoredMessage } from '@/lib/db'
import { hasLocation } from '@/lib/format'
import { LORA_SNR_LIMIT } from '@/lib/coverage/model'
import { matchHop, resolvePath, type RouteNode, type RoutePath, type RouteView, type StopDraft } from '@/lib/routes'
import { useMesh, type RxLogItem } from './mesh'
import { useSettings } from './settings'
import { displayName, senderName, useNotes } from './notes'
import { useUi } from './ui'

/** The route shown on the map, and which of its paths (copies of a message) is highlighted. */
interface RouteState {
  view: RouteView | null
  selected: number
  /** Changes on every show, so the map frames the route again. */
  nonce: number
}

export const useRoute = create<RouteState>(() => ({ view: null, selected: 0, nonce: 0 }))

export function showRoute(view: RouteView) {
  useRoute.setState({ view, selected: 0, nonce: Date.now() })
  useUi.getState().set({ view: 'map' })
}

export const clearRoute = () => useRoute.setState({ view: null, selected: 0 })
export const selectRoutePath = (selected: number) => useRoute.setState({ selected })

const toNode = (c: Contact): RouteNode => {
  const placed = hasLocation(c.lat, c.lon)
  const key = toHex(c.publicKey)
  return { key, name: displayName(key, c.name), radioName: c.name, type: c.type, lat: placed ? c.lat : null, lon: placed ? c.lon : null }
}

/** Every node a hop could be: contacts, plus adverts heard but not added. */
export function routeContext() {
  const { contacts, discovered, selfInfo } = useMesh.getState()
  const byKey = new Map<string, RouteNode>()
  for (const d of Object.values(discovered)) byKey.set(toHex(d.contact.publicKey), toNode(d.contact))
  for (const c of Object.values(contacts)) byKey.set(toHex(c.publicKey), toNode(c))
  const placed = !!selfInfo && hasLocation(selfInfo.lat, selfInfo.lon)
  const self: RouteNode = {
    key: 'self',
    name: selfInfo ? `${selfInfo.name} (you)` : 'You',
    type: selfInfo?.advType ?? AdvType.Chat,
    lat: placed ? selfInfo.lat : null,
    lon: placed ? selfInfo.lon : null,
  }
  const snrFloor = LORA_SNR_LIMIT[selfInfo?.radioSf ?? 8] ?? -10
  return { nodes: [...byKey.values()], self, snrFloor, selfKey: selfInfo ? toHex(selfInfo.publicKey) : '', selfName: selfInfo?.name ?? '' }
}
const context = routeContext
type RouteContext = ReturnType<typeof routeContext>

const hopsText = (n: number) => `${n} ${n === 1 ? 'hop' : 'hops'}`

/** Whether a contact has a stored path to draw (not flood). */
export const hasStoredRoute = (c: Contact) => c.outPathLen !== OUT_PATH_UNKNOWN

export function contactRoute(contact: Contact, note?: string): RouteView {
  const { nodes, self, snrFloor } = context()
  const hops = splitPath(contact.outPathLen, contact.outPath).map(toHex)
  const drafts: StopDraft[] = [{ node: self }, ...hops.map((hash) => ({ hash })), { node: toNode(contact) }]
  return {
    kind: 'contact',
    title: `Route to ${displayName(toHex(contact.publicKey), contact.name)}`,
    detail: hops.length ? `Stored path, ${hopsText(hops.length)}` : 'Direct, no repeaters in between',
    note: note ?? 'The path your radio sends messages along. Replies can come back another way.',
    paths: [resolvePath('Stored path', drafts, nodes)],
    snrFloor,
  }
}

export function traceRoute(trace: TraceResult, title = 'Trace'): RouteView {
  const { nodes, self, snrFloor } = context()
  const hops = trace.pathHashes.map(toHex)
  const drafts: StopDraft[] = [
    { node: self },
    ...hops.map((hash, i) => ({ hash, snr: trace.snrs[i] })),
    { node: self, snr: trace.finalSnr },
  ]
  return {
    kind: 'trace',
    title,
    detail: `${hopsText(hops.length)}, then back to you`,
    note: 'Each leg is labelled with the SNR it was heard at.',
    paths: [resolvePath('Trace', drafts, nodes, { relayOnce: false })],
    snrFloor,
  }
}

/** Whether a message has a route to show: copies heard, or a direct message that came along a stored route. */
export function messageHasRoute(m: StoredMessage): boolean {
  if (m.paths?.length) return true
  const contact = m.convKey.startsWith('c:') ? useMesh.getState().contacts[m.convKey.slice(2)] : undefined
  return m.direction === 'in' && m.pathLen === OUT_PATH_UNKNOWN && !!contact && hasStoredRoute(contact)
}

export function messageRoute(m: StoredMessage): RouteView | null {
  const { nodes, self, snrFloor } = context()
  const contacts = useMesh.getState().contacts
  const out = m.direction === 'out'
  const contact = m.convKey.startsWith('c:') ? contacts[m.convKey.slice(2)] : undefined

  if (!m.paths?.length) {
    if (!out && contact && m.pathLen === OUT_PATH_UNKNOWN && hasStoredRoute(contact)) {
      return contactRoute(
        contact,
        `This message came along a stored route, which the packet doesn't record. Shown instead: your route to ${displayName(toHex(contact.publicKey), contact.name)}, usually the same repeaters in reverse.`,
      )
    }
    return null
  }

  // Channel senders are known only by name, which another node may share.
  let sender: RouteNode
  let guess = false
  if (out) sender = self
  else if (contact) sender = toNode(contact)
  else {
    const named = Object.values(contacts).filter((c) => c.name === m.senderName)
    const match = named.find((c) => c.type === AdvType.Chat) ?? named[0]
    sender = match ? toNode(match) : { key: 'unknown', name: m.senderName || 'Unknown sender', type: AdvType.Chat, lat: null, lon: null }
    guess = !!match
  }

  // A room's posts name their author; a direct message comes from the contact itself.
  const direct = contact && contact.type !== AdvType.Room
  const fromName = direct ? sender.name : m.senderName ? senderName(m.senderName) : (contact ? sender.name : 'unknown sender')

  const copies = [...m.paths].sort((a, b) => a.at - b.at)
  const paths = copies.map((p, i) => {
    const hops = p.hops ? p.hops.split(',') : []
    const drafts: StopDraft[] = [{ node: sender, guess }, ...hops.map((hash) => ({ hash })), { node: self, snr: p.snr }]
    const label = out ? `Relay ${i + 1}` : i === 0 ? 'First heard' : `Copy ${i + 1}`
    return resolvePath(label, drafts, nodes)
  })
  const n = copies.length
  const firstHops = copies[0].hops ? copies[0].hops.split(',').length : 0
  return {
    kind: 'message',
    title: out ? 'Your message' : `Message from ${fromName}`,
    detail: out
      ? `Heard ${n} ${n === 1 ? 'repeater' : 'repeaters'} relay it`
      : n === 1
        ? `Heard once, ${firstHops ? hopsText(firstHops) : 'straight from the sender'}`
        : `Heard ${n} times, by different routes`,
    note: out ? 'Each line ends where you heard a repeater pass it on.' : undefined,
    paths,
    snrFloor,
  }
}

// ---------------------------------------------------------------------------
// Live traffic: packets from the RX log
// ---------------------------------------------------------------------------

export type TrafficKind = 'message' | 'advert' | 'other'

export interface PacketTrace {
  id: number
  at: number
  snr: number
  kind: TrafficKind
  label: string
  /** The sender, when the packet says who it is. */
  from: string | null
  flood: boolean
  /** Flooded packets: the sender, the repeaters that relayed it, then you. */
  path: RoutePath | null
  /** Packets on a stored route list only the hops still ahead of them. */
  ahead: string[]
}

const PACKET_LABEL: Record<number, string> = {
  [PayloadType.Req]: 'Request',
  [PayloadType.Response]: 'Response',
  [PayloadType.TxtMsg]: 'Direct message',
  [PayloadType.Ack]: 'Ack',
  [PayloadType.Advert]: 'Advert',
  [PayloadType.GrpTxt]: 'Channel message',
  [PayloadType.GrpData]: 'Channel data',
  [PayloadType.AnonReq]: 'Login',
  [PayloadType.Path]: 'Path reply',
  [PayloadType.Trace]: 'Trace',
  [PayloadType.Multipart]: 'Multipart',
  [PayloadType.Control]: 'Control',
  [PayloadType.RawCustom]: 'Custom',
}

export function trafficKind(payloadType: number): TrafficKind {
  if (payloadType === PayloadType.Advert) return 'advert'
  if (payloadType === PayloadType.TxtMsg || payloadType === PayloadType.GrpTxt || payloadType === PayloadType.GrpData) return 'message'
  return 'other'
}

/**
 * Who sent a packet: adverts and logins carry the full key, channel messages a name, others one byte of key. A name or
 * a byte can belong to a node you don't know of, so a match on either is only a guess.
 */
function packetOrigin(item: RxLogItem, ctx: RouteContext): { node: RouteNode; guess: boolean } | null {
  const p = item.packet!
  const { nodes, self, selfKey, selfName } = ctx
  const byKey = (hex: string) => (hex === selfKey ? self : nodes.find((n) => n.key === hex))
  if (p.advert) {
    const key = toHex(p.advert.publicKey)
    const known = byKey(key)
    if (known) return { node: known, guess: false }
    // Not a contact, but the advert says where it is.
    const { lat, lon } = p.advert
    const placed = lat !== undefined && lon !== undefined && hasLocation(lat, lon)
    return { node: { key, name: p.advert.name || key.slice(0, 8), type: p.advert.type, lat: placed ? lat : null, lon: placed ? lon : null }, guess: false }
  }
  if (item.sender !== undefined) {
    if (item.sender === selfName) return { node: self, guess: false }
    const named = nodes.filter((n) => (n.radioName ?? n.name) === item.sender)
    const match = named.find((n) => n.type === AdvType.Chat) ?? named[0]
    if (match) return { node: match, guess: true }
    return { node: { key: 'unknown', name: item.sender || 'Unknown sender', type: AdvType.Chat, lat: null, lon: null }, guess: false }
  }
  if (p.payloadType === PayloadType.AnonReq && p.payload.length >= 33) {
    const known = byKey(toHex(p.payload.subarray(1, 33)))
    return known ? { node: known, guess: false } : null
  }
  if (p.srcHash !== undefined) {
    const prefix = p.srcHash.toString(16).padStart(2, '0')
    const candidates = nodes.filter((n) => n.key.startsWith(prefix))
    if (selfKey.startsWith(prefix)) candidates.push(self)
    return candidates.length === 1 ? { node: candidates[0], guess: true } : null
  }
  return null
}

export function packetTrace(item: RxLogItem, ctx: RouteContext = context()): PacketTrace | null {
  const p = item.packet
  if (!p) return null
  const label = PACKET_LABEL[p.payloadType] ?? `Type ${p.payloadType}`
  const flood = p.routeType === RouteType.Flood || p.routeType === RouteType.TransportFlood
  const origin = packetOrigin(item, ctx)
  const base = { id: item.id, at: item.at, snr: item.snr, kind: trafficKind(p.payloadType), label, from: origin?.node.name ?? null, flood }
  // Trace packets carry SNR readings where other packets carry their path.
  if (p.payloadType === PayloadType.Trace) return { ...base, path: null, ahead: [] }
  const hops = p.hops.map(toHex)
  if (!flood) {
    const ahead = hops.map((h) => {
      const m = matchHop(h, ctx.nodes)
      return m.length === 1 ? m[0].name : h
    })
    return { ...base, path: null, ahead }
  }
  const drafts: StopDraft[] = [{ node: origin?.node ?? null, guess: origin?.guess }, ...hops.map((hash) => ({ hash })), { node: ctx.self, snr: item.snr }]
  const path = resolvePath(label, drafts, ctx.nodes)
  // A one-byte guess at the sender that the route rules out was someone else.
  const ruledOut = path.stops[0].outOfRange && p.srcHash !== undefined
  return { ...base, from: ruledOut ? null : base.from, path, ahead: [] }
}

/**
 * A packet's trace, worked out once. A busy mesh brings several packets a second, and the map and the traffic list
 * each want the newest one traced (and the list all of its rows): traces and the node index they're worked out
 * against are kept until the nodes change.
 */
let traced: { against: unknown[]; ctx?: RouteContext; traces: WeakMap<RxLogItem, PacketTrace | null> } = { against: [], traces: new WeakMap() }

export function traceOf(item: RxLogItem): PacketTrace | null {
  const { contacts, discovered, selfInfo } = useMesh.getState()
  // Node names (nicknames too), places and your radio's settings go into a trace.
  const against = [contacts, discovered, selfInfo, useNotes.getState().notes]
  if (against.some((x, i) => x !== traced.against[i])) traced = { against, traces: new WeakMap() }
  let t = traced.traces.get(item)
  if (t === undefined) {
    t = packetTrace(item, (traced.ctx ??= routeContext()))
    traced.traces.set(item, t)
  }
  return t
}

export function packetRoute(t: PacketTrace): RouteView | null {
  if (!t.path) return null
  const hops = t.path.stops.filter((s) => s.hash !== undefined).length
  const time = new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: !useSettings.getState().use24h })
  return {
    kind: 'packet',
    title: t.from ? `${t.label} from ${t.from}` : t.label,
    detail: `Heard at ${time}, ${hops ? hopsText(hops) : 'straight from the sender'}`,
    note: t.from ? undefined : "The packet doesn't say who sent it, so the line starts at the first repeater that can be placed.",
    paths: [t.path],
    snrFloor: context().snrFloor,
  }
}
