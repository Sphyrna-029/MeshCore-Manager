/**
 * Telemetry readings as series to graph: one per LPP channel and type, with axis ticks, gaps and thinning.
 * Pure functions, so the chart only draws.
 */
import type { SensorValue, TelemetryReading } from './db'
import { lppDecimals, lppLabel, lppLabels, lppUnit, SELF_CHANNEL, type LppValue } from './meshcore/lpp'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** LPP types that hold a number but make no sense as a line: a timestamp. */
const NOT_GRAPHED = new Set([133])

/** The plain numbers in a telemetry reply. GPS goes to tracks; axes, colours and timestamps aren't graphed. */
export function sensorValues(values: LppValue[]): SensorValue[] {
  const out: SensorValue[] = []
  for (const v of values) {
    if (typeof v.value !== 'number' || !Number.isFinite(v.value) || NOT_GRAPHED.has(v.type)) continue
    out.push({ channel: v.channel, type: v.type, value: v.value })
  }
  return out
}

export interface Point {
  at: number
  value: number
}

export interface Series {
  /** `channel:type` */
  id: string
  channel: number
  type: number
  label: string
  unit: string
  decimals: number
  /** Oldest first. */
  points: Point[]
}

/**
 * Readings, oldest first, as one series per channel and type. Sensors come first (by channel), then the node's own
 * values (battery, chip temperature). A reply with the same channel and type twice keeps the first. A label names the
 * channel only when another channel measures the same thing.
 */
export function toSeries(readings: TelemetryReading[]): Series[] {
  const byId = new Map<string, Series>()
  for (const r of readings) {
    for (const v of r.values) {
      const id = `${v.channel}:${v.type}`
      let s = byId.get(id)
      if (!s) {
        s = { id, channel: v.channel, type: v.type, label: lppLabel(v.channel, v.type), unit: lppUnit(v.type), decimals: lppDecimals(v.type), points: [] }
        byId.set(id, s)
      }
      if (s.points[s.points.length - 1]?.at !== r.at) s.points.push({ at: r.at, value: v.value })
    }
  }
  const order = (s: Series) => (s.channel === SELF_CHANNEL ? Number.MAX_SAFE_INTEGER : s.channel)
  const series = [...byId.values()].sort((a, b) => order(a) - order(b) || a.type - b.type)
  lppLabels(series).forEach((label, i) => (series[i].label = label))
  return series
}

export const formatValue = (s: Pick<Series, 'decimals' | 'unit'>, v: number) => `${v.toFixed(s.decimals)}${s.unit ? ` ${s.unit}` : ''}`

/** Decimal places that show every multiple of `step` exactly. */
function decimalsOf(step: number) {
  for (let d = 0; d < 8; d++) if (Math.abs(Math.round(step * 10 ** d) - step * 10 ** d) < 1e-6) return d
  return 8
}

/**
 * Value axis: round ticks around the data, about `count` of them. A flat series gets a span of a few steps of its
 * own resolution, so a reading that never changes sits mid-chart instead of filling it with noise.
 */
export function niceTicks(lo: number, hi: number, count = 3, decimals = 0): { lo: number; hi: number; ticks: number[]; decimals: number } {
  const unit = 10 ** -decimals
  if (hi - lo < unit * 4) {
    const mid = (lo + hi) / 2
    lo = mid - unit * 2
    hi = mid + unit * 2
  }
  const raw = (hi - lo) / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(unit, [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw)
  const first = Math.floor(lo / step + 1e-9) * step
  const last = Math.ceil(hi / step - 1e-9) * step
  const ticks: number[] = []
  for (let i = 0; first + i * step <= last + step * 1e-6; i++) ticks.push(+(first + i * step).toFixed(10))
  return { lo: ticks[0], hi: ticks[ticks.length - 1], ticks, decimals: decimalsOf(step) }
}

const TIME_STEPS = [15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY]

/**
 * Time axis: at most `max` ticks on round local times (whole hours, midnights, first of the month), and whether they
 * name days or times of day.
 */
export function timeTicks(t0: number, t1: number, max = 4): { ticks: number[]; days: boolean } {
  const span = Math.max(1, t1 - t0)
  const step = TIME_STEPS.find((s) => span / s <= max)
  const ticks: number[] = []
  const d = new Date(t0)
  if (step === undefined) {
    // Months: the first of each, every `n`th.
    const n = Math.ceil(span / (30 * DAY) / max)
    d.setHours(0, 0, 0, 0)
    d.setDate(1)
    while (d.getTime() < t0) d.setMonth(d.getMonth() + 1)
    d.setMonth(d.getMonth() + ((n - (d.getMonth() % n)) % n))
    for (; d.getTime() <= t1; d.setMonth(d.getMonth() + n)) ticks.push(d.getTime())
    return { ticks, days: true }
  }
  d.setHours(0, 0, 0, 0)
  if (step < DAY) {
    // Each day's round times on the wall clock, so ticks stay on round hours either side of a daylight saving change.
    const seen = new Set<number>()
    for (; d.getTime() <= t1; d.setDate(d.getDate() + 1)) {
      for (let m = 0; m < 24 * 60; m += step / MIN) {
        const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, m).getTime()
        if (t < t0 || t > t1 || seen.has(t)) continue
        seen.add(t)
        ticks.push(t)
      }
    }
    return { ticks, days: false }
  }
  const days = step / DAY
  while (d.getTime() < t0) d.setDate(d.getDate() + 1)
  for (; d.getTime() <= t1; d.setDate(d.getDate() + days)) ticks.push(d.getTime())
  return { ticks, days: true }
}

/**
 * Splits a series where readings stop for a while (four times the usual spacing, and at least an hour), so the line
 * doesn't draw across time nothing was measured.
 */
export function splitAtGaps(points: Point[], minGapMs = HOUR): Point[][] {
  if (points.length < 2) return points.length ? [points] : []
  const gaps = points.slice(1).map((p, i) => p.at - points[i].at)
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
  const limit = Math.max(minGapMs, 4 * median)
  const out: Point[][] = [[points[0]]]
  for (let i = 1; i < points.length; i++) {
    if (gaps[i - 1] > limit) out.push([])
    out[out.length - 1].push(points[i])
  }
  return out
}

/**
 * At most the lowest and highest point in each of `columns` time slices, in time order: enough to draw a line that
 * width without losing a spike.
 */
export function thin(points: Point[], t0: number, t1: number, columns: number): Point[] {
  if (points.length <= columns * 2) return points
  const out: Point[] = []
  const span = Math.max(1, t1 - t0)
  let col = -1
  let lo: Point | null = null
  let hi: Point | null = null
  const flush = () => {
    if (!lo || !hi) return
    if (lo === hi) out.push(lo)
    else out.push(...(lo.at <= hi.at ? [lo, hi] : [hi, lo]))
  }
  for (const p of points) {
    const c = Math.floor(((p.at - t0) / span) * columns)
    if (c !== col) {
      flush()
      col = c
      lo = hi = p
    } else {
      if (p.value < lo!.value) lo = p
      if (p.value > hi!.value) hi = p
    }
  }
  flush()
  return out
}

/** Index of the time in sorted `times` nearest to `t`, or -1 when there are none. */
export function nearestIndex(times: number[], t: number): number {
  if (!times.length) return -1
  let lo = 0
  let hi = times.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo > 0 && t - times[lo - 1] <= times[lo] - t ? lo - 1 : lo
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** Readings as CSV: a UTC time column, then one column per series, blank where a reading lacked it. */
export function toCsv(readings: TelemetryReading[], series: Series[]): string {
  const head = ['time', ...series.map((s) => (s.unit ? `${s.label} [${s.unit}]` : s.label))]
  const rows = readings.map((r) => {
    const cells = series.map((s) => {
      const v = r.values.find((x) => x.channel === s.channel && x.type === s.type)
      return v ? v.value.toFixed(s.decimals) : ''
    })
    return [new Date(r.at).toISOString(), ...cells]
  })
  return [head, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n'
}
