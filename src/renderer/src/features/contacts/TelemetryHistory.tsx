import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { Download, Loader2, Table2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { db, type TelemetryReading } from '@/lib/db'
import { formatClock, formatDay, relativeTime } from '@/lib/format'
import { AdvType, OUT_PATH_UNKNOWN } from '@/lib/meshcore/constants'
import { SELF_CHANNEL } from '@/lib/meshcore/lpp'
import type { Contact } from '@/lib/meshcore/types'
import { formatValue, nearestIndex, niceTicks, splitAtGaps, thin, timeTicks, toCsv, toSeries, type Series } from '@/lib/sensorSeries'
import { clearReadings, restoreReadings } from '@/lib/telemetry'
import { cn } from '@/lib/utils'
import { useMesh } from '@/store/mesh'
import { DEFAULT_LOG_MIN, LOG_INTERVALS, intervalLabel, setLogInterval, startLogging, stopLogging, useSensorLog } from '@/store/sensorLog'
import { useSettings } from '@/store/settings'
import { Segmented } from '../map/coverage/controls'

const HOUR = 3_600_000

const RANGES = [
  { value: '6h', label: '6 h', ms: 6 * HOUR, name: 'the last 6 hours' },
  { value: '24h', label: '24 h', ms: 24 * HOUR, name: 'the last 24 hours' },
  { value: '7d', label: '7 d', ms: 7 * 24 * HOUR, name: 'the last 7 days' },
  { value: '30d', label: '30 d', ms: 30 * 24 * HOUR, name: 'the last 30 days' },
  { value: 'all', label: 'All', ms: Infinity, name: 'all' },
] as const
type RangeId = (typeof RANGES)[number]['value']

/**
 * Chart geometry, in CSS pixels: the plot is drawn at the width it is shown, so text stays its real size. The plot
 * gets taller as it gets wider, so a wide chart doesn't flatten its line.
 */
const plotHeight = (width: number) => Math.round(Math.min(160, Math.max(96, width / 4.5)))
const PAD = { l: 44, r: 8, t: 8 }
/** Room under the plot for the time labels. */
const AXIS_H = 22
/** A gap in the readings at least this wide, in pixels, is labelled. */
const GAP_LABEL_W = 84
/** The newest rows the table shows; the CSV has the rest. */
const TABLE_ROWS = 200

const readingsOf = (key: string, from: number = Dexie.minKey as number) =>
  db.telemetry.where('[key+at]').between([key, from], [key, Dexie.maxKey])

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`

function inMinutes(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

function shortDate(ms: number) {
  const d = new Date(ms)
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Readings saved for a node, graphed over time, and logging them on a timer. */
export function TelemetryHistory({ contact, keyHex, name }: { contact: Contact; keyHex: string; name: string }) {
  const use24h = useSettings((s) => s.use24h)
  const [now, setNow] = useState(() => Date.now())
  const [rangeId, setRangeId] = useState<RangeId | null>(null)
  const [table, setTable] = useState(false)
  const [hoverAt, setHoverAt] = useState<number | null>(null)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  const stored = useLiveQuery(async () => {
    const [first, last, count] = await Promise.all([readingsOf(keyHex).first(), readingsOf(keyHex).last(), readingsOf(keyHex).count()])
    return { first, last, count }
  }, [keyHex])

  // Opens on the last day, or on everything when nothing came in that day.
  const range = RANGES.find((r) => r.value === (rangeId ?? (stored?.last && now - stored.last.at > 24 * HOUR ? 'all' : '24h')))!
  const t1 = Math.max(now, stored?.last?.at ?? 0)
  let t0 = range.ms === Infinity ? (stored?.first?.at ?? t1) : t1 - range.ms
  if (t1 - t0 < HOUR) t0 = t1 - HOUR
  // A minute's resolution is plenty, and keeps the query from rerunning on every render.
  const from = Math.floor(t0 / 60_000) * 60_000

  const queried = useLiveQuery(() => readingsOf(keyHex, from).toArray(), [keyHex, from])
  // Keep the last result on screen while the next range loads, so the charts don't flash.
  const kept = useRef<TelemetryReading[]>([])
  if (queried) kept.current = queried
  const readings = useMemo(() => kept.current.filter((r) => r.at >= t0), [queried, t0]) // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => toSeries(readings), [readings])
  const times = useMemo(() => readings.map((r) => r.at), [readings])

  const hasAny = (stored?.count ?? 0) > 0

  /** Hovering any chart picks the reading nearest that time, in all of them. */
  const hoverNear = useCallback(
    (t: number) => {
      const i = nearestIndex(times, t)
      setHoverAt(i < 0 ? null : times[i])
    },
    [times],
  )

  function step(e: React.KeyboardEvent) {
    if (!times.length) return
    const i = hoverAt === null ? times.length : nearestIndex(times, hoverAt)
    const to =
      e.key === 'ArrowLeft' ? Math.max(0, i - 1)
      : e.key === 'ArrowRight' ? Math.min(times.length - 1, hoverAt === null ? times.length - 1 : i + 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? times.length - 1
      : null
    if (e.key === 'Escape') setHoverAt(null)
    if (to === null) return
    e.preventDefault()
    setHoverAt(times[to])
  }

  async function clear() {
    const gone = await clearReadings(keyHex)
    setHoverAt(null)
    toast(`Cleared ${name}’s telemetry history`, {
      description: `${plural(gone.length, 'reading')} deleted.`,
      action: { label: 'Undo', onClick: () => void restoreReadings(gone) },
    })
  }

  function exportCsv() {
    const day = new Date().toISOString().slice(0, 10)
    const slug = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || keyHex.slice(0, 8)
    download(`${slug}-telemetry-${day}.csv`, toCsv(readings, series))
  }

  const onlyOwn = contact.type === AdvType.Sensor && !!stored?.last && stored.last.values.every((v) => v.channel === SELF_CHANNEL)
  const summary = range.ms === Infinity ? `${plural(readings.length, 'reading')} since ${shortDate(t0)}` : `${plural(readings.length, 'reading')} in ${range.name}`

  return (
    <section className="@container space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">Telemetry history</h3>
          {hasAny && <p className="text-xs text-muted-foreground">{summary}</p>}
        </div>
        {hasAny && (
          <div className="flex items-center gap-2">
            <Segmented label="Time range" value={range.value} options={RANGES} onChange={(v) => { setRangeId(v); setHoverAt(null) }} />
            <Button
              size="icon-sm"
              variant="ghost"
              className={cn('size-7', table && 'bg-secondary text-foreground')}
              aria-pressed={table}
              onClick={() => setTable((t) => !t)}
              title={table ? 'Show as charts' : 'Show as a table'}
              aria-label="Show as a table"
            >
              <Table2 className="size-4" />
            </Button>
          </div>
        )}
      </div>

      {!hasAny && (
        <p className="text-xs text-muted-foreground">
          Nothing saved yet. Every reading you request is kept on this computer; log readings on a timer to graph how they
          change.
        </p>
      )}

      {hasAny &&
        (series.length === 0 ? (
          <p className="text-xs text-muted-foreground">No readings in {range.name}.</p>
        ) : table ? (
          <ReadingsTable readings={readings} series={series} use24h={use24h} />
        ) : (
          <div
            tabIndex={0}
            role="group"
            aria-label={`Telemetry charts, ${summary}. Use the arrow keys to step through the readings.`}
            className={cn(
              'grid touch-pan-y gap-x-10 gap-y-8 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              series.length > 1 && '@3xl:grid-cols-2',
            )}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setHoverAt(null)}
            onKeyDown={step}
            onBlur={() => setHoverAt(null)}
          >
            {series.map((s) => (
              <SeriesChart key={s.id} s={s} t0={t0} t1={t1} hoverAt={hoverAt} onHover={hoverNear} use24h={use24h} rangeName={range.name} />
            ))}
          </div>
        ))}

      <LogControls contact={contact} keyHex={keyHex} lastAt={stored?.last?.at ?? 0} now={now} />
      {onlyOwn && (
        <p className="text-xs text-muted-foreground">
          A sensor tells guests only its battery voltage and chip temperature. Log in to it to get its other readings.
        </p>
      )}

      {hasAny && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!readings.length} onClick={exportCsv} title={`Readings in ${range.name === 'all' ? 'all the history' : range.name}, as CSV`}>
            <Download className="size-4" />
            Download CSV
          </Button>
          <Button size="sm" variant="outline" onClick={() => void clear()}>
            <Trash2 className="size-4" />
            Clear history
          </Button>
        </div>
      )}
    </section>
  )
}

const isMidnight = (t: number) => {
  const d = new Date(t)
  return d.getHours() === 0 && d.getMinutes() === 0
}
const dayLabel = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })

/** One series: its latest (or hovered) value large, its low and high for the range, and its line over time. */
function SeriesChart({
  s,
  t0,
  t1,
  hoverAt,
  onHover,
  use24h,
  rangeName,
}: {
  s: Series
  t0: number
  t1: number
  hoverAt: number | null
  onHover: (t: number) => void
  use24h: boolean
  rangeName: string
}) {
  const [width, setWidth] = useState(0)
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width)
      if (w > 0) setWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const hatch = `gap-${useId()}`

  const plotW = Math.max(40, width - PAD.l - PAD.r)
  const plotH = plotHeight(width)
  const height = PAD.t + plotH + AXIS_H
  const bottom = PAD.t + plotH

  const geo = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    for (const p of s.points) {
      min = Math.min(min, p.value)
      max = Math.max(max, p.value)
    }
    const y = niceTicks(min, max, 3, s.decimals)
    const X = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * plotW
    const Y = (v: number) => PAD.t + (1 - (v - y.lo) / Math.max(1e-9, y.hi - y.lo)) * plotH
    const runs = splitAtGaps(s.points)
    const drawn = runs.map((run) => thin(run, t0, t1, plotW))
    const lines = drawn.filter((r) => r.length > 1).map((r) => r.map((p, i) => `${i ? 'L' : 'M'}${X(p.at).toFixed(1)},${Y(p.value).toFixed(1)}`).join(''))
    // A reading with no neighbour close enough to join gets a dot, or it wouldn't show at all.
    const lone = drawn.filter((r) => r.length === 1).map((r) => r[0])
    // Where readings stopped for a while: shaded, so an empty stretch reads as missing rather than broken.
    const gaps = runs.slice(1).map((run, i) => ({ x0: X(runs[i][runs[i].length - 1].at) + 4, x1: X(run[0].at) - 4 }))
    const times = s.points.map((p) => p.at)
    return { y, X, Y, lines, lone, gaps, times, min, max }
  }, [s, t0, t1, plotW, plotH])

  const time = useMemo(() => {
    const { ticks, days } = timeTicks(t0, t1, Math.max(2, Math.floor(plotW / 72)))
    // On a clock axis, midnight is named by its date and marked, so you can see where each day starts.
    return ticks.map((t) => {
      const midnight = !days && isMidnight(t)
      return { t, rule: days || midnight, strong: midnight, label: days || midnight ? dayLabel(t) : formatClock(t, use24h) }
    })
  }, [t0, t1, plotW, use24h])

  const last = s.points[s.points.length - 1]
  const hi = hoverAt === null ? -1 : nearestIndex(geo.times, hoverAt)
  const hovered = hi >= 0 && geo.times[hi] === hoverAt ? s.points[hi] : null
  const value = hoverAt === null ? last.value : hovered?.value
  const when = hoverAt === null ? relativeTime(last.at) : `${formatDay(hoverAt)}, ${formatClock(hoverAt, use24h)}`
  const fixed = (v: number) => v.toFixed(s.decimals)
  const dot = (p: { at: number; value: number }) => (
    <circle cx={geo.X(p.at)} cy={geo.Y(p.value)} r={4} fill="var(--primary)" stroke="var(--background)" strokeWidth={2} />
  )
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onHover(t0 + ((e.clientX - r.left - PAD.l) / plotW) * (t1 - t0))
  }

  return (
    <figure className="min-w-0">
      <figcaption>
        <div className="flex items-baseline justify-between gap-3">
          <h4 className="min-w-0 truncate text-sm font-medium">{s.label}</h4>
          <p className="shrink-0 text-xs text-muted-foreground tabular-nums" title={`Lowest and highest in ${rangeName === 'all' ? 'all the history' : rangeName}`}>
            Low <span className="text-foreground">{fixed(geo.min)}</span>
            <span aria-hidden> · </span>
            High <span className="text-foreground">{fixed(geo.max)}</span>
          </p>
        </div>
        <p className="flex min-w-0 items-baseline gap-1">
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{value === undefined ? '–' : fixed(value)}</span>
          {s.unit && <span className="text-sm text-muted-foreground">{s.unit}</span>}
          <span className="ml-2 truncate text-xs text-muted-foreground">{value === undefined ? `No reading, ${when}` : when}</span>
        </p>
      </figcaption>
      <div ref={measure} className="mt-2" style={{ height }} onPointerMove={at} onPointerDown={at}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            className="block overflow-visible"
            role="img"
            aria-label={`${s.label}: ${plural(s.points.length, 'reading')}, lowest ${formatValue(s, geo.min)}, highest ${formatValue(s, geo.max)}, latest ${formatValue(s, last.value)}.`}
          >
            <defs>
              <pattern id={hatch} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1={0} x2={0} y1={0} y2={6} stroke="var(--border)" strokeWidth={1.5} />
              </pattern>
            </defs>
            {geo.gaps.map(({ x0, x1 }) =>
              x1 - x0 < 6 ? null : (
                <g key={x0}>
                  <rect x={x0} y={PAD.t} width={x1 - x0} height={plotH} fill={`url(#${hatch})`} />
                  {x1 - x0 >= GAP_LABEL_W && (
                    <text
                      x={(x0 + x1) / 2}
                      y={PAD.t + plotH / 2}
                      dy="0.32em"
                      textAnchor="middle"
                      stroke="var(--background)"
                      strokeWidth={6}
                      strokeLinejoin="round"
                      paintOrder="stroke"
                      className="fill-muted-foreground text-[11px]"
                    >
                      No readings
                    </text>
                  )}
                </g>
              ),
            )}
            {geo.y.ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={width - PAD.r} y1={geo.Y(v)} y2={geo.Y(v)} stroke="var(--border)" strokeWidth={1} />
                <text x={PAD.l - 8} y={geo.Y(v)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {v.toFixed(geo.y.decimals)}
                </text>
              </g>
            ))}
            {time.map(({ t, rule, strong, label }) => {
              const x = geo.X(t)
              const anchor = x > width - 28 ? 'end' : 'middle'
              return (
                <g key={t}>
                  {rule && t > t0 && <line x1={x} x2={x} y1={PAD.t} y2={bottom} stroke="var(--border)" strokeWidth={1} />}
                  <line x1={x} x2={x} y1={bottom} y2={bottom + 4} stroke="var(--border)" strokeWidth={1} />
                  <text x={x} y={bottom + 17} textAnchor={anchor} className={cn('text-[11px]', strong ? 'fill-foreground' : 'fill-muted-foreground')}>
                    {label}
                  </text>
                </g>
              )
            })}
            {geo.lines.map((d, i) => (
              <path key={i} d={d} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {geo.lone.map((p) => (
              <g key={p.at}>{dot(p)}</g>
            ))}
            {hoverAt !== null && (
              <line x1={geo.X(hoverAt)} x2={geo.X(hoverAt)} y1={PAD.t} y2={bottom} stroke="var(--muted-foreground)" strokeOpacity={0.6} strokeWidth={1} />
            )}
            {hovered ? dot(hovered) : hoverAt === null && dot(last)}
          </svg>
        )}
      </div>
    </figure>
  )
}

function ReadingsTable({ readings, series, use24h }: { readings: TelemetryReading[]; series: Series[]; use24h: boolean }) {
  const rows = readings.slice(-TABLE_ROWS).reverse()
  return (
    <div className="space-y-1.5">
      <div className="max-h-80 overflow-auto rounded-md border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-background">
            <tr className="border-b">
              <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">Time</th>
              {series.map((s) => (
                <th key={s.id} className="px-2 py-1.5 text-right align-bottom font-medium text-muted-foreground">
                  {s.label}
                  {s.unit && <span className="block font-normal">{s.unit}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id ?? r.at} className="border-b last:border-b-0">
                <td className="px-2 py-1 whitespace-nowrap text-muted-foreground">
                  {formatDay(r.at)}, {formatClock(r.at, use24h)}
                </td>
                {series.map((s) => {
                  const v = r.values.find((x) => x.channel === s.channel && x.type === s.type)
                  return (
                    <td key={s.id} className="px-2 py-1 text-right font-mono tabular-nums">
                      {v ? v.value.toFixed(s.decimals) : '–'}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {readings.length > TABLE_ROWS && (
        <p className="text-xs text-muted-foreground">
          The newest {TABLE_ROWS} of {readings.length.toLocaleString()}. Download the CSV for every one.
        </p>
      )}
    </div>
  )
}

function LogControls({ contact, keyHex, lastAt, now }: { contact: Contact; keyHex: string; lastAt: number; now: number }) {
  const node = useSensorLog((s) => s.nodes[keyHex])
  const st = useSensorLog((s) => s.status[keyHex])
  const online = useMesh((s) => s.status === 'connected')
  const [pick, setPick] = useState<number>(DEFAULT_LOG_MIN)
  const everyMin = node?.everyMin ?? pick
  const due = Math.max(lastAt, st?.askedAt ?? 0) + everyMin * 60_000

  let status: string
  if (!node) status = 'Ask it for a reading on a timer, to graph how its values change. It carries on in the background while you use the rest of the app.'
  else if (st?.asking) status = 'Asking for a reading…'
  else if (!online) status = 'Logging, paused until a radio is connected.'
  else status = `Logging in the background. ${lastAt ? `Last reading ${relativeTime(lastAt)}, next` : 'First reading'} ${due <= now ? 'any moment now' : `in about ${inMinutes(due - now)}`}.`

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {node && st?.asking && <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />}
        {status}
      </p>
      {node && st?.problem && !st.asking && <p className="text-xs text-warning">{st.problem}</p>}
      {node && contact.outPathLen === OUT_PATH_UNKNOWN && (
        <p className="text-xs text-muted-foreground">No stored route, so each request floods the whole mesh.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={String(everyMin)} onValueChange={(v) => (node ? setLogInterval(keyHex, Number(v)) : setPick(Number(v)))}>
          <SelectTrigger size="sm" className="w-36" aria-label="How often to ask for a reading">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOG_INTERVALS.map((m) => (
              <SelectItem key={m} value={String(m)}>
                {intervalLabel(m)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={() => (node ? stopLogging(keyHex) : startLogging(keyHex, everyMin))}>
          {node ? 'Stop logging' : 'Start logging'}
        </Button>
      </div>
    </div>
  )
}
