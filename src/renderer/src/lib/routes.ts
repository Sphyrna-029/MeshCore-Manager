/**
 * Routes through the mesh, for drawing on the map: a contact's stored path, a trace, or the paths a message was heard
 * along. Packets name each hop by a short prefix of the repeater's public key, so a prefix can match several
 * repeaters, or none you know of. Ambiguous hops are settled by picking the combination that makes the shortest route,
 * and are marked as uncertain. A known node too far from the rest of the route to have relayed it is taken for an
 * unknown one that shares its prefix, and left unplaced rather than drawn as an unlikely long link.
 */
import { AdvType } from './meshcore/constants'

export interface RouteNode {
  /** Public key (hex), or 'self' for this radio. */
  key: string
  /** Your nickname for it, else the name it advertises. */
  name: string
  /** The name it advertises, which channel messages identify senders by. */
  radioName?: string
  type: number
  /** null when the node has not shared a location. */
  lat: number | null
  lon: number | null
}

export interface RouteStop {
  /** The node drawn here; null when nothing known matches the hop, or the sender is unknown. */
  node: RouteNode | null
  /** Hops only: the key prefix as sent on the air (hex). */
  hash?: string
  /** Hops only: how many known nodes share the prefix. */
  matches: number
  /**
   * Known nodes match, but every one is out of reach of the rest of the route, so the stop isn't placed. For a sender
   * known only by name or a one-byte hash, its location is dropped.
   */
  outOfRange?: boolean
  /** SNR (dB) this stop heard the previous one at, when known. */
  snr?: number
}

export interface RoutePath {
  label: string
  stops: RouteStop[]
}

export interface RouteView {
  kind: 'contact' | 'trace' | 'message' | 'packet'
  title: string
  detail: string
  note?: string
  paths: RoutePath[]
  /** Lowest SNR the radio's spreading factor can decode, for rating links. */
  snrFloor: number
}

/** A straight line between two placed stops. Stops without a location in between are skipped over. */
export interface RouteLeg {
  from: RouteNode
  to: RouteNode
  /** Index of the stop the leg ends at. */
  toIndex: number
  /** One or more stops between these two could not be placed. */
  skipped: boolean
  /** Skipped stops, or an end picked from several matching nodes. */
  uncertain: boolean
  /** SNR heard at `to`, and for a leg travelled both ways, at `from` on the way back. */
  snr?: number
  back?: number
  both: boolean
  km: number
}

export type LinkQuality = 'strong' | 'fair' | 'weak'

export const isPlaced = (n: RouteNode | null | undefined): n is RouteNode & { lat: number; lon: number } =>
  !!n && n.lat !== null && n.lon !== null

export function distanceKm(a: { lat: number | null; lon: number | null }, b: { lat: number | null; lon: number | null }): number {
  const rad = Math.PI / 180
  const φ1 = a.lat! * rad
  const φ2 = b.lat! * rad
  const dφ = φ2 - φ1
  const dλ = (b.lon! - a.lon!) * rad
  const h = Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Nodes whose key starts with the hop's prefix. Repeaters first; other nodes only when no repeater matches. */
export function matchHop(hash: string, nodes: RouteNode[]): RouteNode[] {
  const h = hash.toLowerCase()
  const all = nodes.filter((n) => n.key !== 'self' && n.key.startsWith(h))
  const repeaters = all.filter((n) => n.type === AdvType.Repeater)
  return repeaters.length ? repeaters : all
}

/**
 * One stop before resolving: a fixed end, or a hop prefix. `guess` marks an end matched only by name or by a one-byte
 * hash, which may be a different node.
 */
export type StopDraft = { node: RouteNode | null; snr?: number; guess?: boolean } | { hash: string; snr?: number }

/**
 * The longest link a hop is drawn on. A matched node further than this from the route's other stops (this much per hop
 * between them) is taken for an unknown repeater with the same prefix. Hilltop links can come near it; most are far
 * shorter.
 */
export const MAX_LINK_KM = 100
/** What leaving a matched stop unplaced costs, in km of route: a match is kept unless it bends the route further. */
const UNPLACED_KM = MAX_LINK_KM
/** Added to a leg beyond reach, so one is only drawn between ends that are certain. */
const OUT_OF_REACH_KM = 1e6

export interface ResolveOptions {
  /**
   * Each repeater relays a flooded packet once and never relays its own, and a stored route lists each repeater once,
   * so hops are distinct and aren't the ends. Off for traces, which come back the way they went.
   */
  relayOnce?: boolean
}

/**
 * Resolves hop prefixes to nodes: the combination of matches that makes the shortest route, leaving a stop unplaced
 * where every match is out of reach of the stops around it.
 */
export function resolvePath(label: string, drafts: StopDraft[], nodes: RouteNode[], { relayOnce = true }: ResolveOptions = {}): RoutePath {
  const ends = new Set(drafts.flatMap((d) => ('hash' in d || !d.node ? [] : [d.node.key])))
  const matches = drafts.map((d) =>
    'hash' in d ? matchHop(d.hash, nodes).filter((n) => !relayOnce || !ends.has(n.key)) : d.node ? [d.node] : [],
  )
  const placed = matches.map((m) => m.filter(isPlaced))
  // A certain end can't be left out; a hop or a guessed end can, at a cost.
  const dropCost = drafts.map((d, i) => (!placed[i].length ? 0 : 'hash' in d || d.guess ? UNPLACED_KM : Infinity))
  const dropped = (from: number, to: number) => {
    let cost = 0
    for (let i = from; i < to; i++) cost += dropCost[i]
    return cost
  }

  // Shortest route, where each state is a stop placed at one of its matches, reached from the last placed stop before it.
  interface State {
    i: number
    node: RouteNode | null
    cost: number
    prev: State | null
  }
  const start: State = { i: -1, node: null, cost: 0, prev: null }
  const used = (s: State, key: string) => {
    for (let x: State | null = s; x?.node; x = x.prev) if (x.node.key === key) return true
    return false
  }
  const states: State[] = [start]
  for (let i = 0; i < drafts.length; i++) {
    const here: State[] = []
    for (const node of placed[i]) {
      let best: State | null = null
      for (const s of states) {
        let cost = s.cost + dropped(s.i + 1, i)
        if (cost === Infinity) continue
        if (s.node) {
          if (relayOnce && 'hash' in drafts[i] && used(s, node.key)) continue
          const km = distanceKm(s.node, node)
          cost += km + (km > MAX_LINK_KM * (i - s.i) ? OUT_OF_REACH_KM : 0)
        }
        if (!best || cost < best.cost) best = { i, node, cost, prev: s }
      }
      if (best) here.push(best)
    }
    states.push(...here)
  }
  let end = start
  let endCost = Infinity
  for (const s of states) {
    const cost = s.cost + dropped(s.i + 1, drafts.length)
    if (cost < endCost) {
      end = s
      endCost = cost
    }
  }
  const chosen = new Map<number, RouteNode>()
  for (let s: State | null = end; s?.node; s = s.prev) chosen.set(s.i, s.node)

  return {
    label,
    stops: drafts.map((d, i): RouteStop => {
      const outOfRange = !chosen.has(i) && placed[i].length > 0
      let node = chosen.get(i) ?? null
      if (!node) {
        // A hop may still be a matching node that shares no location; an end keeps its name.
        if ('hash' in d) node = matches[i].find((n) => !isPlaced(n)) ?? null
        else if (d.node) node = outOfRange ? { ...d.node, lat: null, lon: null } : d.node
      }
      return {
        node,
        hash: 'hash' in d ? d.hash.toLowerCase() : undefined,
        matches: 'hash' in d ? matches[i].length : 1,
        snr: d.snr,
        ...(outOfRange && { outOfRange }),
      }
    }),
  }
}

/** The lines to draw for a path. A link travelled both ways (traces, echoes) becomes one leg with both SNRs. */
export function routeLegs(path: RoutePath): RouteLeg[] {
  const legs: RouteLeg[] = []
  let last = -1
  path.stops.forEach((stop, i) => {
    if (!isPlaced(stop.node)) return
    if (last >= 0 && path.stops[last].node!.key !== stop.node.key) {
      const a = path.stops[last]
      const skipped = i - last > 1
      const uncertain = skipped || a.matches > 1 || stop.matches > 1
      const reverse = legs.find((l) => !l.both && l.from.key === stop.node!.key && l.to.key === a.node!.key)
      if (reverse) {
        reverse.both = true
        reverse.back = stop.snr
        reverse.uncertain ||= uncertain
      } else {
        legs.push({ from: a.node!, to: stop.node, toIndex: i, skipped, uncertain, snr: stop.snr, both: false, km: distanceKm(a.node!, stop.node) })
      }
    }
    last = i
  })
  return legs
}

/** Rates an SNR by its margin over what the spreading factor can still decode. */
export function linkQuality(snr: number, floor: number): LinkQuality {
  const margin = snr - floor
  return margin >= 10 ? 'strong' : margin >= 5 ? 'fair' : 'weak'
}

export const formatSnr = (snr: number) => `${snr >= 0 ? '' : '−'}${Math.abs(snr).toFixed(1)} dB`

export function legLabel(leg: RouteLeg): string {
  if (!leg.both) return leg.snr === undefined ? '' : formatSnr(leg.snr)
  const parts = [leg.snr !== undefined && `${formatSnr(leg.snr)} out`, leg.back !== undefined && `${formatSnr(leg.back)} back`]
  return parts.filter(Boolean).join(', ')
}

export const formatKm = (km: number) => (km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`)

/** 1-based hop numbers for the map: each placed node is numbered where it first appears. */
export function hopNumbers(path: RoutePath): Map<string, number> {
  const out = new Map<string, number>()
  path.stops.forEach((s, i) => {
    if (s.hash !== undefined && isPlaced(s.node) && !out.has(s.node.key)) out.set(s.node.key, i)
  })
  return out
}
