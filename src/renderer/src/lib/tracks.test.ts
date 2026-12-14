import { describe, expect, it } from 'vitest'
import type { TrackPoint } from './db'
import type { LppValue } from './meshcore/lpp'
import { gpsFromLpp, mergeFix, trackStats } from './tracks'

const point = (id: number, at: number, lat: number, lon: number, until = at): TrackPoint => ({ id, key: 'k', at, until, lat, lon, source: 'telemetry' })
const gps = (lat: number, lon: number): LppValue => ({ channel: 1, type: 136, name: 'GPS', unit: '', value: { lat, lon, alt: 0 } })

describe('node tracks', () => {
  it('starts a track with the first fix', () => {
    expect(mergeFix('k', undefined, { lat: -36.8, lon: 174.7, at: 1000, source: 'advert' })).toEqual({
      kind: 'add',
      point: { key: 'k', at: 1000, until: 1000, lat: -36.8, lon: 174.7, source: 'advert' },
    })
  })

  it('extends the last point when the node has not moved', () => {
    // 0.0001° of latitude is about 11 m
    expect(mergeFix('k', point(7, 1000, -36.8, 174.7), { lat: -36.8001, lon: 174.7, at: 2000, source: 'telemetry' })).toEqual({
      kind: 'extend',
      id: 7,
      until: 2000,
    })
  })

  it('adds a point when the node has moved', () => {
    // 0.001° of latitude is about 111 m
    const r = mergeFix('k', point(7, 1000, -36.8, 174.7), { lat: -36.801, lon: 174.7, at: 2000, source: 'telemetry' })
    expect(r.kind).toBe('add')
  })

  it('ignores fixes older than the track', () => {
    expect(mergeFix('k', point(7, 1000, -36.8, 174.7, 5000), { lat: -36.9, lon: 174.7, at: 4000, source: 'advert' })).toEqual({ kind: 'none' })
  })

  it('reads GPS from telemetry, skipping a GPS with no fix', () => {
    const battery: LppValue = { channel: 1, type: 116, name: 'Voltage', unit: 'V', value: 4.08 }
    expect(gpsFromLpp([battery, gps(-36.87, 174.77)])).toEqual({ lat: -36.87, lon: 174.77 })
    expect(gpsFromLpp([battery, gps(0, 0)])).toBeNull()
    expect(gpsFromLpp([battery])).toBeNull()
  })

  it('measures distance and time along a track', () => {
    const s = trackStats([point(1, 0, -36.8, 174.7), point(2, 60_000, -36.81, 174.7, 120_000)])
    expect(s.km).toBeCloseTo(1.112, 2)
    expect(s.ms).toBe(120_000)
  })
})
