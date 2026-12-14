import { useMemo, useRef, useState } from 'react'
import type { NoiseSample } from '@/store/mesh'

const W = 720
const H = 220
const PAD = { l: 44, r: 12, t: 12, b: 24 }

/** Noise floor over time: one series, so the panel title names it and no legend box is drawn. */
export function NoiseChart({ samples, use24h }: { samples: NoiseSample[]; use24h: boolean }) {
  const [hover, setHover] = useState<number | null>(null)
  const svg = useRef<SVGSVGElement>(null)

  const geo = useMemo(() => {
    if (samples.length < 2) return null
    const t0 = samples[0].at
    const t1 = samples[samples.length - 1].at
    const vals = samples.map((s) => s.noiseFloor)
    // Clean 5 dB ticks around the data.
    const lo = Math.floor((Math.min(...vals) - 2) / 5) * 5
    const hi = Math.ceil((Math.max(...vals) + 2) / 5) * 5
    const x = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r)
    const y = (v: number) => PAD.t + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - PAD.t - PAD.b)
    const ticks: number[] = []
    for (let v = lo; v <= hi; v += 5) ticks.push(v)
    const path = samples.map((s, i) => `${i ? 'L' : 'M'}${x(s.at).toFixed(1)},${y(s.noiseFloor).toFixed(1)}`).join('')
    return { x, y, ticks, path, t0, t1 }
  }, [samples])

  if (!geo) return <p className="py-10 text-center text-sm text-muted-foreground">Collecting samples…</p>

  const fmt = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: !use24h })
  const h = hover !== null ? samples[hover] : null

  return (
    <div className="relative">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label="Noise floor in dBm over time"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = svg.current!.getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          let best = 0
          for (let i = 0; i < samples.length; i++) if (Math.abs(geo.x(samples[i].at) - px) < Math.abs(geo.x(samples[best].at) - px)) best = i
          setHover(best)
        }}
      >
        {geo.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--border)" strokeWidth={1} />
            <text x={PAD.l - 6} y={geo.y(v)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10px]">
              {v}
            </text>
          </g>
        ))}
        <text x={PAD.l} y={H - 6} className="fill-muted-foreground text-[10px]">
          {fmt(geo.t0)}
        </text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-muted-foreground text-[10px]">
          {fmt(geo.t1)}
        </text>
        <path d={geo.path} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {h && (
          <>
            <line x1={geo.x(h.at)} x2={geo.x(h.at)} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted-foreground)" strokeWidth={1} />
            <circle cx={geo.x(h.at)} cy={geo.y(h.noiseFloor)} r={4} fill="var(--primary)" stroke="var(--background)" strokeWidth={2} />
          </>
        )}
        {/* Wide transparent hit area so hovering doesn't need pixel precision. */}
        <rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} fill="transparent" />
      </svg>
      {h && (
        <div
          className="pointer-events-none absolute top-2 rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
          style={{ left: `min(calc(${(geo.x(h.at) / W) * 100}% + 8px), calc(100% - 150px))` }}
        >
          <div className="text-muted-foreground">{fmt(h.at)}</div>
          <div className="font-mono">noise {h.noiseFloor} dBm</div>
          <div className="font-mono text-muted-foreground">last RSSI {h.rssi} dBm</div>
          <div className="font-mono text-muted-foreground">SNR {h.snr.toFixed(1)} dB</div>
        </div>
      )}
    </div>
  )
}
