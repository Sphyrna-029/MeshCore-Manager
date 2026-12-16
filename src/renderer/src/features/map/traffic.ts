/**
 * Live traffic on the map. Each packet heard travels as a dot from its sender through the repeaters that relayed it,
 * drawing its path behind it; the path then fades. A leg that passes repeaters which can't be placed is dashed, as it
 * isn't one link. A ring at your radio marks each arrival. Frames are only drawn
 * while something moves or fades, and with reduced motion the dots and rings are skipped.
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
/** While only fading, redraw a few times a second rather than every frame. */
const FADE_FRAME_MS = 200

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

export function createTraffic(map: Map) {
  let anims: Anim[] = []
  let raf = 0
  let lastPaint = 0

  function paint(now: number) {
    const src = map.getSource('traffic') as GeoJSONSource | undefined
    if (!src) return
    const features: Feature[] = []
    for (const a of anims) {
      const t = now - a.start
      const share = a.travel ? Math.min(1, t / a.travel) : 1
      const fade = t < a.travel ? 1 : Math.max(0, 1 - (t - a.travel) / TRAIL_MS)
      if (a.coords.length > 1) {
        // The legs travelled so far, the one under way ending at the dot, in runs of solid or dashed legs.
        let pts = a.coords
        if (share < 1) {
          const { at, index } = pointAlong(a, share)
          pts = [...a.coords.slice(0, index), at]
          features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { kind: a.kind, role: 'pulse' } })
        }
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
    src.setData({ type: 'FeatureCollection', features })
  }

  function frame(now: number) {
    raf = 0
    anims = anims.filter((a) => now - a.start - a.travel < TRAIL_MS)
    const moving = anims.some((a) => now - a.start < a.travel + RING_MS)
    if (moving || now - lastPaint >= FADE_FRAME_MS || !anims.length) {
      paint(now)
      lastPaint = now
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
      if (!raf) raf = requestAnimationFrame(frame)
    },
    /** Shows nothing until the next packet. */
    clear() {
      anims = []
      paint(performance.now())
    },
    destroy() {
      cancelAnimationFrame(raf)
      raf = 0
      anims = []
    },
  }
}

export type TrafficLayer = ReturnType<typeof createTraffic>
