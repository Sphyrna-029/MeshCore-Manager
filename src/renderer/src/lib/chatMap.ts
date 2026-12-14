/**
 * Chat on the map: each message placed where its sender was when they wrote it, as far as this computer knows. A
 * tracked node's trail says where it was at the time; otherwise the node's advertised location stands in, which may
 * have changed since.
 */
import type { StoredMessage, TrackPoint } from './db'
import type { Contact } from './meshcore/types'
import { hasLocation } from './format'

/** A trail position confirmed longer than this before a message is a last known position, not where they were. */
export const STALE_FIX_MS = 15 * 60_000
/** How many of the newest bubbles show their text. Older ones show only the sender's name. */
export const OPEN_BUBBLES = 5

// A sender's clock is trusted for when a message was written unless it puts the message far before its arrival, or
// after it. Messages collected from the radio after a while away arrive late, so their own time is the better one.
const MAX_EARLY_MS = 7 * 86_400_000
const MAX_LATE_MS = 5 * 60_000

export type PlaceSource = 'track' | 'advert' | 'self'

export interface Placement {
  lat: number
  lon: number
  source: PlaceSource
  /** Trails only: how long before the message the position was last confirmed, in ms. 0 when it covers the message. */
  fixAge?: number
}

export interface MapMessage {
  id: number
  /** When it was written, in local ms. */
  at: number
  out: boolean
  /** The sender: a node's public key (hex), 'self', or null when it can't be told. */
  who: string | null
  /** The name it was sent under. */
  senderName: string
  text: string
  place: Placement | null
  /** Why it has no place on the map. */
  problem?: string
}

export interface PlaceContext {
  /** Every node this radio knows, contacts and nodes only heard advertising, by public key (hex). */
  nodes: Record<string, Contact>
  /** This radio's location, if set. */
  self: { lat: number; lon: number } | null
  /** Trails of tracked nodes, oldest point first. */
  tracks: Record<string, TrackPoint[]>
}

export function messageTime(m: Pick<StoredMessage, 'senderTimestamp' | 'receivedAt'>): number {
  const sent = m.senderTimestamp * 1000
  if (sent > m.receivedAt + MAX_LATE_MS || sent < m.receivedAt - MAX_EARLY_MS) return m.receivedAt
  return Math.min(sent, m.receivedAt)
}

/**
 * Who sent a message in a conversation (`c:<key>` or `ch:<secret>`). Channel messages carry only a name, so they match
 * the one known node that uses it. Room posts carry the author's key prefix.
 */
export function senderOf(m: StoredMessage, convKey: string, nodes: Record<string, Contact>): { who: string } | { problem: string } {
  if (m.direction === 'out') return { who: 'self' }
  if (convKey.startsWith('ch:')) {
    const keys = Object.keys(nodes).filter((k) => nodes[k].name === m.senderName)
    if (keys.length === 1) return { who: keys[0] }
    return { problem: keys.length ? `${keys.length} nodes use this name` : 'No known node uses this name' }
  }
  const convId = convKey.slice(convKey.indexOf(':') + 1)
  const prefix = m.senderKey && m.senderKey !== convId ? m.senderKey : convId
  const keys = Object.keys(nodes).filter((k) => k.startsWith(prefix))
  return keys.length === 1 ? { who: keys[0] } : { problem: 'Not a known node' }
}

/** Where a sender was at time `at`. */
export function placeAt(who: string, at: number, ctx: PlaceContext): Placement | { problem: string } {
  if (who === 'self') {
    return ctx.self && hasLocation(ctx.self.lat, ctx.self.lon)
      ? { lat: ctx.self.lat, lon: ctx.self.lon, source: 'self' }
      : { problem: 'Your radio has no location set' }
  }
  const trail = ctx.tracks[who]
  if (trail?.length && trail[0].at <= at) {
    let p = trail[0]
    for (const q of trail) {
      if (q.at > at) break
      p = q
    }
    return { lat: p.lat, lon: p.lon, source: 'track', fixAge: Math.max(0, at - p.until) }
  }
  const node = ctx.nodes[who]
  if (node && hasLocation(node.lat, node.lon)) return { lat: node.lat, lon: node.lon, source: 'advert' }
  return { problem: 'Has not shared a location' }
}

/** A conversation's messages, oldest first, each with its sender and place. */
export function placeMessages(messages: StoredMessage[], convKey: string, ctx: PlaceContext): MapMessage[] {
  return messages.map((m) => {
    const at = messageTime(m)
    const base = { id: m.id!, at, out: m.direction === 'out', senderName: m.senderName ?? '', text: m.text }
    const sender = senderOf(m, convKey, ctx.nodes)
    if ('problem' in sender) return { ...base, who: null, place: null, problem: sender.problem }
    const place = placeAt(sender.who, at, ctx)
    if ('problem' in place) return { ...base, who: sender.who, place: null, problem: place.problem }
    return { ...base, who: sender.who, place }
  })
}

export interface Bubble {
  message: MapMessage
  place: Placement
  /** Shows its text; otherwise only the sender's name. */
  open: boolean
  selected: boolean
}

/**
 * The conversation as of message `cursor` (an index into `list`): each sender's latest placed message up to it, oldest
 * first. The newest few, and the one at the cursor, show their text. `mark` highlights the one at the cursor.
 */
export function bubblesAt(list: MapMessage[], cursor: number, mark: boolean): Bubble[] {
  const latest = new Map<string, number>()
  for (let i = 0; i <= cursor && i < list.length; i++) {
    const m = list[i]
    if (m.who && m.place) latest.set(m.who, i)
  }
  const order = [...latest.values()].sort((a, b) => a - b)
  const openFrom = order.length - OPEN_BUBBLES
  return order.map((i, n) => ({ message: list[i], place: list[i].place!, open: n >= openFrom || i === cursor, selected: mark && i === cursor }))
}
