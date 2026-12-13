/**
 * Routes through the mesh, for drawing on the map: a contact's stored path, a trace, or the paths a message was heard
 * along. Packets name each hop by a short prefix of the repeater's public key, so a prefix can match several
 * repeaters, or none you know of. Ambiguous hops are settled by picking the combination that makes the shortest route,
 * and are marked as uncertain.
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

/** One stop before resolving: a fixed end, or a hop prefix. */
export type StopDraft = { node: RouteNode | null; snr?: number } | { hash: string; snr?: number }

/** Resolves hop prefixes to nodes, choosing among ambiguous matches the combination that makes the shortest route. */
export function resolvePath(label: string, drafts: StopDraft[], nodes: RouteNode[]): RoutePath {
  const matches = drafts.map((d) => ('hash' in d ? matchHop(d.hash, nodes) : [d.node]))
  const options = matches.map((m) => {
    const placed = m.filter(isPlaced)
    return placed.length ? placed : [m[0] ?? null]
  })

  // Shortest path through the options; stops that can't be placed are passed through without moving.
  type State = { at: RouteNode | null; cost: number; picks: (RouteNode | null)[] }
  let states: State[] = [{ at: null, cost: 0, picks: [] }]
  for (const opts of options) {
    if (!opts.some(isPlaced)) {
      states = states.map((s) => ({ ...s, picks: [...s.picks, opts[0]] }))
      continue
    }
    states = opts.map((o) => {
      let best = states[0]
      let bestCost = Infinity
      for (const s of states) {
        const cost = s.cost + (s.at ? distanceKm(s.at, o!) : 0)
        if (cost < bestCost) {
          bestCost = cost
          best = s
        }
      }
      return { at: o, cost: bestCost, picks: [...best.picks, o] }
    })
  }
  const picks = states.reduce((a, b) => (b.cost < a.cost ? b : a)).picks

  return {
    label,
    stops: drafts.map((d, i) => ({
      node: picks[i] ?? null,
      hash: 'hash' in d ? d.hash.toLowerCase() : undefined,
      matches: 'hash' in d ? matches[i].length : 1,
      snr: d.snr,
    })),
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
