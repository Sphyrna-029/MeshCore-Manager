import { describe, expect, it } from 'vitest'
import type { TelemetryReading } from './db'
import { decodeLpp, type LppValue } from './meshcore/lpp'
import { nearestIndex, niceTicks, sensorValues, splitAtGaps, thin, timeTicks, toCsv, toSeries, type Point } from './sensorSeries'

const MIN = 60_000
const HOUR = 60 * MIN
const lpp = (channel: number, type: number, value: LppValue['value']): LppValue => ({ channel, type, name: '', unit: '', value })
const reading = (at: number, values: TelemetryReading['values']): TelemetryReading => ({ key: 'k', at, values })

describe('sensor values', () => {
  it('keeps plain numbers, and drops positions, axes and timestamps', () => {
    const values = [
      lpp(1, 116, 4.08),
      lpp(1, 136, { lat: -36.8, lon: 174.7, alt: 0 }),
      lpp(2, 113, [0, 0, 1]),
      lpp(2, 133, 1_700_000_000),
      lpp(2, 103, 18.4),
    ]
    expect(sensorValues(values)).toEqual([
      { channel: 1, type: 116, value: 4.08 },
      { channel: 2, type: 103, value: 18.4 },
    ])
  })

  it('reads a real reply', () => {
    // battery 4.08 V, temperature 18.4 °C and humidity 71.5 % on channel 2
    const bytes = Uint8Array.from([1, 116, 0x01, 0x98, 2, 103, 0x00, 0xb8, 2, 104, 143])
    expect(sensorValues(decodeLpp(bytes))).toEqual([
      { channel: 1, type: 116, value: 4.08 },
      { channel: 2, type: 103, value: 18.4 },
      { channel: 2, type: 104, value: 71.5 },
    ])
  })
})

describe('series', () => {
  it('puts sensors first and the node’s own values last, with names for what they measure', () => {
    const series = toSeries([
      reading(1000, [
        { channel: 1, type: 116, value: 4.1 },
        { channel: 1, type: 103, value: 31 },
        { channel: 3, type: 115, value: 1013.2 },
        { channel: 2, type: 104, value: 70 },
        { channel: 2, type: 103, value: 18.4 },
      ]),
    ])
    expect(series.map((s) => s.label)).toEqual(['Temperature', 'Humidity', 'Pressure', 'Chip temperature', 'Battery voltage'])
    expect(series[0]).toMatchObject({ unit: '°C', decimals: 1 })
  })

  it('names the channel only where two channels measure the same thing', () => {
    const series = toSeries([
      reading(1000, [
        { channel: 2, type: 103, value: 18.4 },
        { channel: 3, type: 103, value: 4.2 },
        { channel: 3, type: 104, value: 80 },
      ]),
    ])
    expect(series.map((s) => s.label)).toEqual(['Temperature (ch 2)', 'Temperature (ch 3)', 'Humidity'])
  })

  it('gives each series the readings that had it, oldest first', () => {
    const series = toSeries([
      reading(1000, [{ channel: 2, type: 103, value: 18 }]),
      reading(2000, [
        { channel: 2, type: 103, value: 19 },
        { channel: 2, type: 103, value: 99 },
        { channel: 1, type: 116, value: 4 },
      ]),
    ])
    expect(series[0].points).toEqual([
      { at: 1000, value: 18 },
      { at: 2000, value: 19 },
    ])
    expect(series[1].points).toEqual([{ at: 2000, value: 4 }])
  })
})

describe('value axis', () => {
  it('rounds the ticks around the data', () => {
    expect(niceTicks(17.3, 19.8, 3, 1)).toEqual({ lo: 17, hi: 20, ticks: [17, 18, 19, 20], decimals: 0 })
    expect(niceTicks(3.91, 4.12, 3, 2)).toEqual({ lo: 3.9, hi: 4.2, ticks: [3.9, 4, 4.1, 4.2], decimals: 1 })
  })

  it('centres a flat series in a few steps of its resolution', () => {
    expect(niceTicks(18.4, 18.4, 3, 1)).toEqual({ lo: 18.2, hi: 18.6, ticks: [18.2, 18.4, 18.6], decimals: 1 })
    expect(niceTicks(0, 0, 3, 0)).toEqual({ lo: -2, hi: 2, ticks: [-2, 0, 2], decimals: 0 })
  })
})

describe('time axis', () => {
  it('ticks on round local hours for a day', () => {
    const t1 = new Date(2026, 11, 16, 14, 37).getTime()
    const { ticks, days } = timeTicks(t1 - 24 * HOUR, t1, 4)
    expect(days).toBe(false)
    expect(ticks.length).toBeGreaterThanOrEqual(3)
    expect(ticks.length).toBeLessThanOrEqual(4)
    for (const t of ticks) {
      const d = new Date(t)
      expect(d.getMinutes()).toBe(0)
      expect(d.getHours() % 6).toBe(0)
    }
  })

  it('ticks on midnights for a week, and firsts of the month for longer', () => {
    const t1 = new Date(2026, 11, 16, 14, 37).getTime()
    const week = timeTicks(t1 - 7 * 24 * HOUR, t1, 4)
    expect(week.days).toBe(true)
    expect(week.ticks.length).toBeLessThanOrEqual(4)
    for (const t of week.ticks) expect(new Date(t).getHours()).toBe(0)

    const year = timeTicks(new Date(2026, 0, 10).getTime(), t1, 4)
    expect(year.ticks.length).toBeLessThanOrEqual(4)
    for (const t of year.ticks) expect(new Date(t).getDate()).toBe(1)
  })
})

describe('gaps and thinning', () => {
  const every = (n: number, ms: number, from = 0): Point[] => Array.from({ length: n }, (_, i) => ({ at: from + i * ms, value: i }))

  it('breaks the line where readings stopped', () => {
    const before = every(10, 30 * MIN)
    const after = every(10, 30 * MIN, before[9].at + 5 * HOUR)
    const runs = splitAtGaps([...before, ...after])
    expect(runs.map((r) => r.length)).toEqual([10, 10])
  })

  it('keeps a few missed replies joined up', () => {
    const points = every(20, 30 * MIN).filter((_, i) => i !== 5 && i !== 6)
    expect(splitAtGaps(points)).toHaveLength(1)
  })

  it('thins to two points a column without losing a spike', () => {
    const points = every(10_000, MIN).map((p) => ({ ...p, value: 0 }))
    points[4321] = { ...points[4321], value: 50 }
    const out = thin(points, 0, points[9999].at, 100)
    expect(out.length).toBeLessThanOrEqual(200)
    expect(out.some((p) => p.value === 50)).toBe(true)
    expect(out.every((p, i) => i === 0 || p.at > out[i - 1].at)).toBe(true)
  })

  it('finds the nearest reading', () => {
    expect(nearestIndex([], 5)).toBe(-1)
    expect(nearestIndex([10, 20, 30], 14)).toBe(0)
    expect(nearestIndex([10, 20, 30], 16)).toBe(1)
    expect(nearestIndex([10, 20, 30], 99)).toBe(2)
    expect(nearestIndex([10, 20, 30], -5)).toBe(0)
  })
})

describe('CSV', () => {
  it('has a column per series, blank where a reading lacked it', () => {
    const readings = [
      reading(Date.UTC(2026, 11, 16, 1, 0), [
        { channel: 2, type: 103, value: 18.4 },
        { channel: 1, type: 116, value: 4.08 },
      ]),
      reading(Date.UTC(2026, 11, 16, 1, 30), [{ channel: 1, type: 116, value: 4.071 }]),
    ]
    expect(toCsv(readings, toSeries(readings))).toBe(
      'time,Temperature [°C],Battery voltage [V]\n' +
        '2026-12-16T01:00:00.000Z,18.4,4.08\n' +
        '2026-12-16T01:30:00.000Z,,4.07\n',
    )
  })
})
