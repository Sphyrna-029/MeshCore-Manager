import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

/** Chart geometry, in CSS pixels: the plot is drawn at the width it is shown, so text stays its real size. */
/** Plot height: short in a side panel, taller across a page, so a wide chart doesn't flatten its line. */
const plotHeight = (width: number) => Math.round(Math.min(140, Math.max(64, width / 9)))
const PAD = { l: 44, r: 8, t: 10, b: 6 }
const AXIS_H = 18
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
  const [width, setWidth] = useState(0)
  const wrap = useRef<HTMLDivElement>(null)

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

  // The charts come and go (table view, empty ranges): measure whichever element is there now.
  const measure = useCallback((el: HTMLDivElement | null) => {
    wrap.current = el
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width)
      if (w > 0) setWidth(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const plotW = Math.max(40, width - PAD.l - PAD.r)
  const hasAny = (stored?.count ?? 0) > 0

  function pointAt(clientX: number) {
    const r = wrap.current!.getBoundingClientRect()
    const t = t0 + ((clientX - r.left - PAD.l) / plotW) * (t1 - t0)
    const i = nearestIndex(times, t)
    setHoverAt(i < 0 ? null : times[i])
  }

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
    <section className="space-y-3">
      <h3 className="text-sm font-medium">Telemetry history</h3>

      {!hasAny && (
        <p className="text-xs text-muted-foreground">
          Nothing saved yet. Every reading you request is kept on this computer; log readings on a timer to graph how they
          change.
        </p>
      )}

      {hasAny && (
        <>
          <div className="flex items-center justify-between gap-2">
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

          {series.length === 0 ? (
            <p className="text-xs text-muted-foreground">No readings in {range.name}.</p>
          ) : table ? (
            <ReadingsTable readings={readings} series={series} use24h={use24h} />
          ) : (
            <div className="space-y-2">
              <p className="h-4 text-xs text-muted-foreground" aria-live="off">
                {hoverAt !== null ? `${formatDay(hoverAt)}, ${formatClock(hoverAt, use24h)}` : summary}
              </p>
              <div
                ref={measure}
                tabIndex={0}
                role="group"
                aria-label={`Telemetry charts, ${summary}. Use the arrow keys to step through the readings.`}
                className="touch-pan-y space-y-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onPointerMove={(e) => pointAt(e.clientX)}
                onPointerDown={(e) => pointAt(e.clientX)}
                onPointerLeave={(e) => e.pointerType === 'mouse' && setHoverAt(null)}
                onKeyDown={step}
                onBlur={() => setHoverAt(null)}
              >
                {width > 0 &&
                  series.map((s, i) => (
                    <SeriesChart key={s.id} s={s} t0={t0} t1={t1} width={width} hoverAt={hoverAt} axis={i === series.length - 1} use24h={use24h} />
                  ))}
              </div>
            </div>
          )}
        </>
      )}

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

function SeriesChart({
  s,
  t0,
  t1,
  width,
  hoverAt,
  axis,
  use24h,
}: {
  s: Series
  t0: number
  t1: number
  width: number
  hoverAt: number | null
  axis: boolean
  use24h: boolean
}) {
  const plotW = Math.max(40, width - PAD.l - PAD.r)
  const PLOT_H = plotHeight(width)
  const height = PAD.t + PLOT_H + PAD.b + (axis ? AXIS_H : 0)

  const geo = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    for (const p of s.points) {
      min = Math.min(min, p.value)
      max = Math.max(max, p.value)
    }
    const y = niceTicks(min, max, 3, s.decimals)
    const X = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * plotW
    const Y = (v: number) => PAD.t + (1 - (v - y.lo) / Math.max(1e-9, y.hi - y.lo)) * PLOT_H
    const runs = splitAtGaps(s.points).map((run) => thin(run, t0, t1, plotW))
    const lines = runs.filter((r) => r.length > 1).map((r) => r.map((p, i) => `${i ? 'L' : 'M'}${X(p.at).toFixed(1)},${Y(p.value).toFixed(1)}`).join(''))
    // A reading with no neighbour close enough to join gets a dot, or it wouldn't show at all.
    const lone = runs.filter((r) => r.length === 1).map((r) => r[0])
    const times = s.points.map((p) => p.at)
    return { y, X, Y, lines, lone, times, min, max }
  }, [s, t0, t1, plotW, PLOT_H])

  const time = useMemo(() => {
    const { ticks, days } = timeTicks(t0, t1, Math.max(2, Math.floor(plotW / 64)))
    return ticks.map((t) => ({ t, label: days ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }) : formatClock(t, use24h) }))
  }, [t0, t1, plotW, use24h])

  const last = s.points[s.points.length - 1]
  const hi = hoverAt === null ? -1 : nearestIndex(geo.times, hoverAt)
  const hovered = hi >= 0 && geo.times[hi] === hoverAt ? s.points[hi] : null
  const shown = hoverAt === null ? formatValue(s, last.value) : hovered ? formatValue(s, hovered.value) : '–'
  const dot = (p: { at: number; value: number }, key?: string | number) => (
    <circle key={key} cx={geo.X(p.at)} cy={geo.Y(p.value)} r={4} fill="var(--primary)" stroke="var(--background)" strokeWidth={2} />
  )

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="truncate text-muted-foreground">{s.label}</span>
        <span className="shrink-0 font-mono tabular-nums">{shown}</span>
      </div>
      <svg
        width={width}
        height={height}
        className="block overflow-visible"
        role="img"
        aria-label={`${s.label}: ${plural(s.points.length, 'reading')}, lowest ${formatValue(s, geo.min)}, highest ${formatValue(s, geo.max)}, latest ${formatValue(s, last.value)}.`}
      >
        {geo.y.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={width - PAD.r} y1={geo.Y(v)} y2={geo.Y(v)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.l - 6} y={geo.Y(v)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">
              {v.toFixed(geo.y.decimals)}
            </text>
          </g>
        ))}
        {axis &&
          time.map(({ t, label }) => {
            const x = geo.X(t)
            const anchor = x > width - 24 ? 'end' : 'middle'
            return (
              <g key={t}>
                <line x1={x} x2={x} y1={PAD.t + PLOT_H} y2={PAD.t + PLOT_H + 4} stroke="var(--border)" strokeWidth={1} />
                <text x={x} y={PAD.t + PLOT_H + PAD.b + 12} textAnchor={anchor} className="fill-muted-foreground text-[10px]">
                  {label}
                </text>
              </g>
            )
          })}
        {geo.lines.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {geo.lone.map((p) => dot(p, p.at))}
        {hoverAt !== null && (
          <line x1={geo.X(hoverAt)} x2={geo.X(hoverAt)} y1={PAD.t} y2={PAD.t + PLOT_H} stroke="var(--muted-foreground)" strokeWidth={1} />
        )}
        {hovered ? dot(hovered) : hoverAt === null && dot(last)}
      </svg>
    </div>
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
