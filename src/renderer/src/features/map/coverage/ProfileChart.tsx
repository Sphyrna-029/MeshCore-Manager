import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProfileSample } from '@/lib/coverage'

// Ported from map.meshcore.io (src/profile-chart.js), MIT License, Copyright (c) 2025 Rastislav Vysoky.

const H = 200
const PAD = { l: 48, r: 10, t: 10, b: 22 }

const COLORS = {
  terrain: 'color-mix(in oklab, var(--muted-foreground) 38%, var(--card))',
  terrainEdge: 'var(--muted-foreground)',
  trees: 'color-mix(in oklab, var(--success) 70%, transparent)',
  buildings: 'color-mix(in oklab, var(--foreground) 45%, var(--card))',
  fresnel: 'color-mix(in oklab, var(--destructive) 12%, transparent)',
  fresnelEdge: 'color-mix(in oklab, var(--destructive) 55%, transparent)',
  los: 'var(--primary)',
  blocked: 'var(--destructive)',
}

function niceStep(range: number, targetCount: number) {
  const raw = range / targetCount
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= raw) ?? raw
}

/**
 * Terrain profile between two antennas: the ground (raised by the earth's bulge, so the line of sight is straight),
 * trees and buildings on it, the line of sight and the first Fresnel zone around it.
 */
export function ProfileChart({ samples, hover, onHover }: { samples: ProfileSample[]; hover: number | null; onHover: (i: number | null) => void }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(320)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.round(entry.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const geo = useMemo(() => {
    if (samples.length < 2) return null
    const distance = samples[samples.length - 1].x
    let low = Infinity
    let high = -Infinity
    for (const { ground, top, los, fresnel } of samples) {
      low = Math.min(low, ground)
      high = Math.max(high, top, los + fresnel)
    }
    const span = Math.max(20, high - low)
    low -= span * 0.05
    high += span * 0.08
    const plotW = width - PAD.l - PAD.r
    const plotH = H - PAD.t - PAD.b
    const x = (d: number) => PAD.l + (d / distance) * plotW
    const y = (h: number) => PAD.t + ((high - h) / (high - low)) * plotH
    const f = (n: number) => n.toFixed(1)
    // at most ~2 points per pixel for the long paths
    const stride = Math.max(1, Math.floor(samples.length / (plotW * 2)))
    const pick = samples.filter((_, i) => i % stride === 0 || i === samples.length - 1)
    const line = (fn: (s: ProfileSample) => number) => pick.map((s, i) => `${i ? 'L' : 'M'}${f(x(s.x))},${f(y(fn(s)))}`).join('')
    const area = (fn: (s: ProfileSample) => number) => `M${f(x(0))},${f(y(low))}${line(fn).replace(/^M/, 'L')}L${f(x(distance))},${f(y(low))}Z`

    const fresnel =
      pick.map((s, i) => `${i ? 'L' : 'M'}${f(x(s.x))},${f(y(s.los + s.fresnel))}`).join('') +
      [...pick]
        .reverse()
        .map((s) => `L${f(x(s.x))},${f(y(s.los - s.fresnel))}`)
        .join('') +
      'Z'

    // each building as a block: a filled line would turn narrow buildings into spikes
    const half = (samples[1].x - samples[0].x) / 2
    let buildings = ''
    for (const s of samples) {
      if (s.buildings <= 0) continue
      const left = x(Math.max(0, s.x - half))
      const right = x(Math.min(distance, s.x + half))
      const top = y(s.ground + s.buildings)
      buildings += `M${f(left)},${f(top)}H${f(Math.max(left + 1, right))}V${f(y(low))}H${f(left)}Z`
    }

    // where trees, buildings or terrain cut the line of sight
    let blocked = ''
    let drawing = false
    for (const s of samples) {
      if (s.top > s.los) {
        blocked += `${drawing ? 'L' : 'M'}${f(x(s.x))},${f(y(s.top))}`
        drawing = true
      } else drawing = false
    }

    // elevation grid lines, bent by the earth's bulge like the terrain
    const step = niceStep(high - low, 4)
    const gridPoints = Array.from({ length: 41 }, (_, j) => samples[Math.round((j / 40) * (samples.length - 1))])
    const mid = samples[samples.length >> 1].bulge
    const grid: Array<{ h: number; d: string }> = []
    for (let h = Math.ceil((low - mid) / step) * step; h <= high; h += step) {
      grid.push({ h, d: gridPoints.map((s, i) => `${i ? 'L' : 'M'}${f(x(s.x))},${f(y(h + s.bulge))}`).join('') })
    }
    const ticks: number[] = []
    for (let h = Math.ceil(low / step) * step; h <= high; h += step) ticks.push(h)
    const kmStep = niceStep(distance / 1000, Math.max(2, Math.floor(plotW / 70)))
    const kms: number[] = []
    for (let km = 0; km <= distance / 1000 + 1e-9; km += kmStep) kms.push(km)

    return {
      x,
      y,
      plotW,
      distance,
      fresnel,
      trees: area((s) => s.ground + s.trees),
      ground: area((s) => s.ground),
      groundEdge: line((s) => s.ground),
      buildings,
      blocked,
      grid,
      ticks,
      kms,
    }
  }, [samples, width])

  if (!geo) return null
  const first = samples[0]
  const last = samples[samples.length - 1]
  const h = hover !== null ? samples[hover] : null

  return (
    <div ref={wrap} className="relative">
      <svg
        width={width}
        height={H}
        role="img"
        aria-label="Terrain profile with line of sight and Fresnel zone"
        className="block touch-none"
        onPointerLeave={() => onHover(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const share = (e.clientX - r.left - PAD.l) / geo.plotW
          onHover(share < 0 || share > 1 ? null : Math.round(share * (samples.length - 1)))
        }}
      >
        <defs>
          <clipPath id="profile-plot">
            <rect x={PAD.l} y={PAD.t} width={geo.plotW} height={H - PAD.t - PAD.b} />
          </clipPath>
        </defs>
        <g clipPath="url(#profile-plot)">
          {geo.grid.map((g) => (
            <path key={g.h} d={g.d} fill="none" stroke="var(--border)" strokeWidth={1} />
          ))}
          <path d={geo.fresnel} fill={COLORS.fresnel} stroke={COLORS.fresnelEdge} strokeWidth={1} />
          <path d={geo.trees} fill={COLORS.trees} />
          {geo.buildings && <path d={geo.buildings} fill={COLORS.buildings} />}
          <path d={geo.ground} fill={COLORS.terrain} />
          <path d={geo.groundEdge} fill="none" stroke={COLORS.terrainEdge} strokeWidth={1.2} />
          {geo.blocked && <path d={geo.blocked} fill="none" stroke={COLORS.blocked} strokeWidth={2.5} strokeLinecap="round" />}
          <line x1={geo.x(0)} y1={geo.y(first.los)} x2={geo.x(geo.distance)} y2={geo.y(last.los)} stroke={COLORS.los} strokeWidth={2} />
          <line x1={geo.x(0) + 1.5} x2={geo.x(0) + 1.5} y1={geo.y(first.ground)} y2={geo.y(first.los)} stroke="var(--foreground)" strokeWidth={3} />
          <line x1={geo.x(geo.distance) - 1.5} x2={geo.x(geo.distance) - 1.5} y1={geo.y(last.ground)} y2={geo.y(last.los)} stroke="var(--foreground)" strokeWidth={3} />
          {h && <line x1={geo.x(h.x)} x2={geo.x(h.x)} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted-foreground)" strokeWidth={1} />}
        </g>
        {geo.ticks.map((t) => (
          <text key={t} x={PAD.l - 6} y={geo.y(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">
            {Math.round(t)} m
          </text>
        ))}
        {geo.kms.map((km) => (
          <text key={km} x={geo.x(km * 1000)} y={H - 6} textAnchor={km === 0 ? 'start' : 'middle'} className="fill-muted-foreground text-[10px] tabular-nums">
            {km === 0 ? '0' : `${+km.toFixed(2)} km`}
          </text>
        ))}
        <text x={PAD.l + 4} y={PAD.t + 12} className="fill-foreground text-[10px] font-semibold">
          A
        </text>
        <text x={width - PAD.r - 4} y={PAD.t + 12} textAnchor="end" className="fill-foreground text-[10px] font-semibold">
          B
        </text>
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-3 rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
          style={geo.x(h.x) > width - 190 ? { right: width - geo.x(h.x) + 8 } : { left: geo.x(h.x) + 8 }}
        >
          <div className="font-medium tabular-nums">{(h.x / 1000).toFixed(2)} km</div>
          <div className="text-muted-foreground tabular-nums">
            Ground {Math.round(h.ground - h.bulge)} m{h.trees > 0.5 && ` + ${Math.round(h.trees)} m trees`}
          </div>
          {h.buildings > 0 && (
            <div className="text-muted-foreground tabular-nums">
              Building {Math.round(h.buildings)} m{h.estimated && ' (height assumed)'}
            </div>
          )}
          <div className="text-muted-foreground tabular-nums">
            Line of sight {h.los - h.top >= 0 ? `${Math.round(h.los - h.top)} m above` : `${Math.round(h.top - h.los)} m below`}
          </div>
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <Swatch fill={COLORS.terrain} label="Terrain" />
        <Swatch fill={COLORS.trees} label="Trees" />
        {geo.buildings && <Swatch fill={COLORS.buildings} label="Buildings" />}
        <Swatch line={COLORS.los} label="Line of sight" />
        <Swatch fill={COLORS.fresnel} stroke={COLORS.fresnelEdge} label="Fresnel zone" />
        {geo.blocked && <Swatch line={COLORS.blocked} label="Blocked" />}
      </div>
    </div>
  )
}

function Swatch({ fill, stroke, line, label }: { fill?: string; stroke?: string; line?: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="12" height="10" aria-hidden>
        {line ? <line x1="0" x2="12" y1="5" y2="5" stroke={line} strokeWidth={2} /> : <rect x="0.5" y="0.5" width="11" height="9" rx="2" fill={fill} stroke={stroke} />}
      </svg>
      {label}
    </span>
  )
}
