/** Building node tracks from position fixes. */
import type { TrackPoint } from './db'
import type { LppValue } from './meshcore/lpp'
import { distanceKm } from './routes'

/**
 * A fix closer than this to the last point counts as the same place. Telemetry GPS is rounded to 0.0001° (about 11 m),
 * and GPS wanders by a few metres even when standing still.
 */
export const SAME_PLACE_M = 25

export interface Fix {
  lat: number
  lon: number
  at: number
  source: TrackPoint['source']
}

export type TrackChange = { kind: 'add'; point: TrackPoint } | { kind: 'extend'; id: number; until: number } | { kind: 'none' }

/** How a new fix changes a track whose newest point is `last`. Fixes older than the newest point are ignored. */
export function mergeFix(key: string, last: TrackPoint | undefined, fix: Fix): TrackChange {
  if (last && fix.at <= last.until) return { kind: 'none' }
  if (last && last.id !== undefined && distanceKm(last, fix) * 1000 < SAME_PLACE_M) return { kind: 'extend', id: last.id, until: fix.at }
  return { kind: 'add', point: { key, at: fix.at, until: fix.at, lat: fix.lat, lon: fix.lon, source: fix.source } }
}

/** The GPS position in a telemetry reply, or null if it has none. 0, 0 means the GPS has no fix yet. */
export function gpsFromLpp(values: LppValue[]): { lat: number; lon: number } | null {
  for (const v of values) {
    if (v.name !== 'GPS' || typeof v.value !== 'object' || Array.isArray(v.value)) continue
    const { lat, lon } = v.value
    if (lat === 0 && lon === 0) continue
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue
    return { lat, lon }
  }
  return null
}

/** Distance along a track and the time it spans. Points must be oldest first. */
export function trackStats(points: TrackPoint[]): { km: number; ms: number } {
  let km = 0
  for (let i = 1; i < points.length; i++) km += distanceKm(points[i - 1], points[i])
  return { km, ms: points.length ? points[points.length - 1].until - points[0].at : 0 }
}
