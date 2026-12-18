/**
 * Live traffic on the map. Each packet heard travels as a dot from its sender through the repeaters that relayed it,
 * drawing its path behind it; the path then fades. A leg that passes repeaters which can't be placed is dashed, as it
 * isn't one link. A ring at your radio marks each arrival. Frames are only drawn
 * while something moves or fades, and with reduced motion the dots and rings are skipped.
 *
 * Every change is sent to the map's worker to be cut into tiles, and the map then redraws, so changes are kept few.
 * The dots and rings move from their own small source, at most about 72 times a second: on a 144 Hz display that's every
 * other frame, which the map can keep up with in 3D, where it couldn't with every frame. The paths are redrawn a few
 * times a second.
 */
import { MercatorCoordinate, type GeoJSONSource, type Map } from 'maplibre-gl'
import type { Feature } from 'geojson'
import { isPlaced } from '@/lib/routes'
import type { PacketTrace, TrafficKind } from '@/store/route'

export const TRAIL_MS = 20_000
const LEG_MS = 650
const MAX_TRAVEL_MS = 3_200
const RING_MS = 1_200
const MAX_PACKETS = 250
/** How often the paths are redrawn while a dot draws one, and while they only fade. */
const TRAIL_FRAME_MS = 100
const FADE_FRAME_MS = 250
const DOT_RATE = 72

type LngLat = [number, number]

interface Anim {
  kind: TrafficKind
  coords: LngLat[]
  /** For each leg (coords[i] to coords[i + 1]): it passes stops that can't be placed. */
  gaps: boolean[]
  /** Cumulative distance along `coords`, in Mercator units. */
  dist: number[]
  heard: LngLat | null
  start: number
  travel: number
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function pointAlong(a: Anim, share: number): { at: LngLat; index: number } {
  const total = a.dist[a.dist.length - 1]
  const target = total * share
  let i = 1
  while (i < a.dist.length - 1 && a.dist[i] < target) i++
  const span = a.dist[i] - a.dist[i - 1] || 1
  const f = Math.min(1, Math.max(0, (target - a.dist[i - 1]) / span))
  const p = MercatorCoordinate.fromLngLat(a.coords[i - 1])
  const q = MercatorCoordinate.fromLngLat(a.coords[i])
  const at = new MercatorCoordinate(p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f).toLngLat()
  return { at: [at.lng, at.lat], index: i }
}

/** The path from the sender to the point `share` of the way along it. */
function along(a: Anim, share: number): LngLat[] {
  const { at, index } = pointAlong(a, share)
  return [...a.coords.slice(0, index), at]
}

export function createTraffic(map: Map) {
  let anims: Anim[] = []
  let raf = 0
  let lastTrails = -Infinity
  /** A packet came in or went since the paths were last drawn. */
  let changed = false
  let dotsShown = false
  /** The display's frames a second, measured while packets move, and frames since the dots last moved. */
  let rate = 60
  let lastFrame = 0
  let skipped = 0

  function paintTrails(now: number) {
    const src = map.getSource('traffic') as GeoJSONSource | undefined
    if (!src) return
    const features: Feature[] = []
    for (const a of anims) {
      if (a.coords.length < 2) continue
      const t = now - a.start
      const share = a.travel ? Math.min(1, t / a.travel) : 1
      const fade = t < a.travel ? 1 : Math.max(0, 1 - (t - a.travel) / TRAIL_MS)
      // The legs travelled so far, the one under way ending where the dot is now, in runs of solid or dashed legs.
      const pts = share < 1 ? along(a, share) : a.coords
      let run: LngLat[] = [pts[0]]
      for (let k = 0; k < pts.length - 1; k++) {
        run.push(pts[k + 1])
        if (k === pts.length - 2 || a.gaps[k + 1] !== a.gaps[k]) {
          const properties = { kind: a.kind, opacity: 0.85 * fade, dashed: a.gaps[k] }
          features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run }, properties })
          run = [pts[k + 1]]
        }
      }
    }
    void src.setData({ type: 'FeatureCollection', features })
  }

  /** The packets' dots and the rings at your radio. Returns whether any was drawn. */
  function paintDots(now: number): boolean {
    const src = map.getSource('traffic-dots') as GeoJSONSource | undefined
    if (!src) return false
    const features: Feature[] = []
    for (const a of anims) {
      const t = now - a.start
      if (a.coords.length > 1 && t < a.travel) {
        const at = pointAlong(a, t / a.travel).at
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { kind: a.kind, role: 'pulse' } })
      }
      const since = t - a.travel
      if (a.heard && since >= 0 && since < RING_MS && !reducedMotion()) {
        const k = since / RING_MS
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: a.heard },
          properties: { kind: a.kind, role: 'ring', radius: 8 + 16 * k, opacity: 1 - k },
        })
      }
    }
    if (features.length || dotsShown) void src.setData({ type: 'FeatureCollection', features })
    return features.length > 0
  }

  function frame(now: number) {
    raf = 0
    const dt = now - lastFrame
    lastFrame = now
    if (dt > 2 && dt < 50) rate += (1000 / dt - rate) * 0.1
    const before = anims.length
    anims = anims.filter((a) => now - a.start - a.travel < TRAIL_MS)
    if (anims.length !== before) changed = true
    // Every nth frame, evenly, n being 1 up to 100 Hz or so, 2 at 120 to 165 Hz. Paths change on the same frames.
    if (++skipped >= Math.max(1, Math.round(rate / DOT_RATE)) || !anims.length) {
      skipped = 0
      dotsShown = paintDots(now)
      const drawing = anims.some((a) => now - a.start < a.travel)
      if (changed || now - lastTrails >= (drawing ? TRAIL_FRAME_MS : FADE_FRAME_MS)) {
        paintTrails(now)
        lastTrails = now
        changed = false
      }
    }
    if (anims.length) raf = requestAnimationFrame(frame)
  }

  return {
    /**
     * Shows a packet heard at `selfAt` (your radio, when it has a location). `ageMs` places one heard earlier part-way
     * through its fade, without travelling.
     */
    add(trace: PacketTrace, selfAt: LngLat | null, ageMs = 0) {
      const coords: LngLat[] = []
      const gaps: boolean[] = []
      let lastKey = ''
      let passed = false
      for (const stop of trace.path?.stops ?? []) {
        if (!isPlaced(stop.node)) {
          passed = coords.length > 0
          continue
        }
        if (stop.node.key === lastKey) continue
        if (coords.length) gaps.push(passed)
        passed = false
        lastKey = stop.node.key
        coords.push([stop.node.lon, stop.node.lat])
      }
      const heard = selfAt
      if (coords.length < 2 && !heard) return
      const dist = [0]
      for (let i = 1; i < coords.length; i++) {
        const p = MercatorCoordinate.fromLngLat(coords[i - 1])
        const q = MercatorCoordinate.fromLngLat(coords[i])
        dist.push(dist[i - 1] + Math.hypot(q.x - p.x, q.y - p.y))
      }
      const travel = ageMs || reducedMotion() || coords.length < 2 ? 0 : Math.min(MAX_TRAVEL_MS, (coords.length - 1) * LEG_MS)
      anims.push({ kind: trace.kind, coords, gaps, dist, heard: ageMs ? null : heard, start: performance.now() - ageMs, travel })
      if (anims.length > MAX_PACKETS) anims.splice(0, anims.length - MAX_PACKETS)
      // One that doesn't travel (heard earlier, or with reduced motion) is drawn whole straight away.
      if (!travel) changed = true
      if (!raf) raf = requestAnimationFrame(frame)
    },
    /** Shows nothing until the next packet. */
    clear() {
      anims = []
      const now = performance.now()
      paintTrails(now)
      dotsShown = true
      dotsShown = paintDots(now)
    },
    destroy() {
      cancelAnimationFrame(raf)
      raf = 0
      anims = []
    },
  }
}

export type TrafficLayer = ReturnType<typeof createTraffic>
