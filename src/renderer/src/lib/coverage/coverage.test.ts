import { describe, expect, it } from 'vitest'
import { antennaPatternGain, clutterLoss, distanceAndBearing, getSensitivity, knifeEdgeLoss, toWorldPixels, type ProfileResult } from './model'
import { readPolygonFeatures, readPolygons } from './mvt'
import { DEFAULT_SETTINGS, getClearance, getLinkBars, getProfileLines, sanitizeSettings, validRadio } from './index'

describe('propagation', () => {
  it('knife-edge loss follows ITU-R P.526', () => {
    expect(knifeEdgeLoss(-1)).toBe(0)
    // grazing incidence: about 6 dB
    expect(knifeEdgeLoss(0)).toBeCloseTo(6.0, 0)
    expect(knifeEdgeLoss(1)).toBeCloseTo(13.9, 0)
    expect(knifeEdgeLoss(2)).toBeGreaterThan(knifeEdgeLoss(1))
  })

  it('clutter loss only applies below the clutter', () => {
    expect(clutterLoss(20, 15, 868)).toBe(0)
    const handheld = clutterLoss(2, 15, 868)
    expect(handheld).toBeGreaterThan(15)
    expect(handheld).toBeLessThan(25)
    expect(clutterLoss(2, 10, 868)).toBeLessThan(handheld)
  })

  it('receiver sensitivity from bandwidth and spreading factor', () => {
    // -174 + 10 log10(62500) + 6 dB noise figure - 10 dB SNR limit for SF8
    expect(getSensitivity({ bw: 62.5, sf: 8 })).toBeCloseTo(-130.04, 1)
    expect(getSensitivity({ bw: 62.5, sf: 12 })).toBeCloseTo(getSensitivity({ bw: 62.5, sf: 8 }) - 10, 5)
    expect(getSensitivity({ bw: 250, sf: 8 })).toBeCloseTo(getSensitivity({ bw: 62.5, sf: 8 }) + 6.02, 1)
  })

  it('directional antenna patterns', () => {
    const yagi = { antennaType: 'yagi' as const, beamWidth: 60, direction: 90 }
    expect(antennaPatternGain({ ...yagi, antennaType: 'omni' }, 270)).toBe(0)
    expect(antennaPatternGain(yagi, 90)).toBeCloseTo(0, 5)
    // half the beam width off the axis: -3 dB
    expect(antennaPatternGain(yagi, 120)).toBeCloseTo(-3, 5)
    expect(antennaPatternGain(yagi, 60)).toBeCloseTo(-3, 5)
    // side lobes and the back lobe
    expect(antennaPatternGain(yagi, 180)).toBe(-20)
    expect(antennaPatternGain(yagi, 270)).toBeCloseTo(-15, 5)
    expect(antennaPatternGain({ ...yagi, antennaType: 'panel' }, 270)).toBe(-25)
  })

  it('geodesy helpers', () => {
    const { distance, bearing } = distanceAndBearing({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })
    expect(distance / 1000).toBeCloseTo(111.19, 1)
    expect(bearing).toBeCloseTo(90, 5)
    expect(distanceAndBearing({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }).bearing).toBeCloseTo(0, 5)
    expect(toWorldPixels(0, 0, 512)).toEqual([256, 256])
  })
})

describe('link helpers', () => {
  it('bars from link margin', () => {
    expect(getLinkBars(25)).toBe(3)
    expect(getLinkBars(20)).toBe(3)
    expect(getLinkBars(15)).toBe(2)
    expect(getLinkBars(0)).toBe(1)
    expect(getLinkBars(-0.1)).toBe(0)
  })

  it('sanitizes stored settings', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS)
    const s = sanitizeSettings({ txPower: 30, distanceKm: 99, antennaType: 'dish', clutter: false, ridgeRounding: 0.5, antennaHeight: -3 })
    expect(s.txPower).toBe(30)
    expect(s.distanceKm).toBe(DEFAULT_SETTINGS.distanceKm)
    expect(s.antennaType).toBe('omni')
    expect(s.clutter).toBe(false)
    expect(s.ridgeRounding).toBe(0.5)
    expect(s.antennaHeight).toBe(DEFAULT_SETTINGS.antennaHeight)
  })

  it('validates radio values', () => {
    expect(validRadio({ freq: 869.618, bw: 62.5, sf: 8 })).toBe(true)
    expect(validRadio({ freq: 0, bw: 62.5, sf: 8 })).toBe(false)
    expect(validRadio({ freq: 869.618, bw: 62.5, sf: 13 })).toBe(false)
    expect(validRadio(null)).toBe(false)
  })
})

describe('profile', () => {
  // flat ground at 50 m, 2 km, samples every 20 m
  function flat(bump = 0): ProfileResult {
    const n = 101
    const elevations = new Float32Array(n).fill(50)
    elevations[50] += bump
    return {
      distance: 2000,
      bearing: 0,
      backBearing: 180,
      stepLength: 20,
      elevations,
      trees: new Float32Array(n),
      buildings: new Float32Array(n),
      buildingsEstimated: new Uint8Array(n),
      withBuildings: false,
      wavelength: 299.792458 / 868,
      refractionK: 4 / 3,
      losses: { freeSpace: 0, diffraction: 0, clutterA: 0, clutterB: 0, total: 0 },
      margin: 0,
      incomplete: false,
      stats: {},
    }
  }

  it('flat ground with 10 m masts is clear', () => {
    const samples = getProfileLines(flat(), 10, 10)
    expect(samples).toHaveLength(101)
    expect(samples[0].los).toBe(60)
    expect(samples[100].los).toBe(60)
    // the first Fresnel zone is widest in the middle: sqrt(λ d1 d2 / d)
    expect(samples[50].fresnel).toBeCloseTo(Math.sqrt(((299.792458 / 868) * 1000 * 1000) / 2000), 5)
    expect(getClearance(samples).status).toBe('clear')
  })

  it('a hill in the Fresnel zone or across the line of sight', () => {
    expect(getClearance(getProfileLines(flat(5), 10, 10)).status).toBe('fresnel')
    expect(getClearance(getProfileLines(flat(30), 10, 10)).status).toBe('blocked')
  })
})

// ---------------------------------------------------------------------------
// A hand-built vector tile: one layer with two polygon features

function varint(n: number, out: number[]) {
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80)
    n >>>= 7
  }
  out.push(n)
}
const field = (num: number, type: number, out: number[]) => varint(num * 8 + type, out)
function bytes(num: number, data: number[], out: number[]) {
  field(num, 2, out)
  varint(data.length, out)
  out.push(...data)
}
const str = (s: string) => [...new TextEncoder().encode(s)]
const zigzag = (n: number) => (n << 1) ^ (n >> 31)
function packed(num: number, values: number[], out: number[]) {
  const data: number[] = []
  for (const v of values) varint(v, data)
  bytes(num, data, out)
}
/** a closed square ring at (x, y) of a size: MoveTo, 3 × LineTo, ClosePath */
function square(x: number, y: number, size: number, cursor: { x: number; y: number }) {
  const points = [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
  ]
  const geometry: number[] = []
  points.forEach(([px, py], i) => {
    if (i === 0) geometry.push((1 & 7) | (1 << 3))
    if (i === 1) geometry.push((2 & 7) | (3 << 3))
    geometry.push(zigzag(px - cursor.x), zigzag(py - cursor.y))
    cursor.x = px
    cursor.y = py
  })
  geometry.push((7 & 7) | (1 << 3))
  return geometry
}
function feature(classIndex: number, geometry: number[]) {
  const out: number[] = []
  packed(2, [0, classIndex], out)
  field(3, 0, out)
  varint(3, out)
  packed(4, geometry, out)
  return out
}
function tile() {
  const layer: number[] = []
  bytes(1, str('landcover'), layer)
  bytes(2, feature(0, square(0, 0, 100, { x: 0, y: 0 })), layer)
  bytes(2, feature(1, square(200, 200, 50, { x: 0, y: 0 })), layer)
  bytes(3, str('class'), layer)
  for (const v of ['wood', 'grass']) {
    const value: number[] = []
    bytes(1, str(v), value)
    bytes(4, value, layer)
  }
  field(5, 0, layer)
  varint(4096, layer)
  const other: number[] = []
  bytes(1, str('water'), other)
  const out: number[] = []
  bytes(3, other, out)
  bytes(3, layer, out)
  return new Uint8Array(out).buffer
}

describe('vector tile reader', () => {
  it('reads polygons of one layer, filtered by properties', () => {
    const { extent, rings } = readPolygons(tile(), 'landcover', (p) => p.class === 'wood')
    expect(extent).toBe(4096)
    expect(rings).toEqual([[0, 0, 100, 0, 100, 100, 0, 100]])
  })

  it('reads features with their properties', () => {
    const { features } = readPolygonFeatures(tile(), 'landcover', () => true)
    expect(features.map((f) => f.properties.class)).toEqual(['wood', 'grass'])
    expect(features[1].rings[0]).toEqual([200, 200, 250, 200, 250, 250, 200, 250])
  })

  it('skips missing layers', () => {
    expect(readPolygons(tile(), 'building', () => true).rings).toEqual([])
  })
})
