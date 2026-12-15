import { useEffect, useRef } from 'react'
import type { IControl, Map } from 'maplibre-gl'
import { RotateCcw, RotateCw } from 'lucide-react'

/** A click turns to the next of the eight compass points. */
const STEP_DEG = 45
/** Holding a button longer than this keeps the map turning. */
const HOLD_MS = 300
const TURN_DEG_PER_S = 40

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** An empty control in MapLibre's own button group, for React to fill. */
export class ControlSlot implements IControl {
  readonly el = document.createElement('div')
  constructor(className = 'maplibregl-ctrl maplibregl-ctrl-group') {
    this.el.className = className
  }
  onAdd() {
    return this.el
  }
  onRemove() {
    this.el.remove()
  }
}

/**
 * The bearing `dir` steps from `bearing`: the next multiple of STEP_DEG that way. A higher bearing turns the map
 * anticlockwise on screen.
 */
export function nextBearing(bearing: number, dir: 1 | -1): number {
  const at = bearing / STEP_DEG
  const near = Math.round(at)
  // Already on a compass point (allowing for rounding): go to the next one.
  const from = Math.abs(at - near) < 1e-6 ? near : dir > 0 ? Math.floor(at) : Math.ceil(at)
  return (from + dir) * STEP_DEG
}

function TurnButton({ map, dir, label }: { map: Map; dir: 1 | -1; label: string }) {
  const hold = useRef<{ timer: number; raf?: number } | null>(null)

  /** Stops a hold. Returns whether the map had started turning. */
  const release = () => {
    const h = hold.current
    if (!h) return false
    clearTimeout(h.timer)
    if (h.raf !== undefined) cancelAnimationFrame(h.raf)
    hold.current = null
    return h.raf !== undefined
  }
  useEffect(
    () => () => {
      release()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const step = () => map.easeTo({ bearing: nextBearing(map.getBearing(), dir), duration: reducedMotion() ? 0 : 300 })

  return (
    <button
      type="button"
      aria-label={label}
      title={`${label}. Hold to keep turning`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        release()
        const h: { timer: number; raf?: number } = { timer: 0 }
        h.timer = window.setTimeout(() => {
          map.stop()
          let last = performance.now()
          const frame = (t: number) => {
            map.setBearing(map.getBearing() + (dir * TURN_DEG_PER_S * (t - last)) / 1000)
            last = t
            h.raf = requestAnimationFrame(frame)
          }
          h.raf = requestAnimationFrame(frame)
        }, HOLD_MS)
        hold.current = h
      }}
      onPointerUp={() => {
        if (hold.current && !release()) step()
      }}
      onPointerCancel={release}
      onLostPointerCapture={release}
      // Keyboard presses arrive as clicks with no pointer behind them; pointer presses are handled above.
      onClick={(e) => e.detail === 0 && step()}
    >
      {dir > 0 ? <RotateCcw className="mx-auto block size-4 text-foreground" aria-hidden /> : <RotateCw className="mx-auto block size-4 text-foreground" aria-hidden />}
    </button>
  )
}

/** Buttons that turn the map left and right, for the 3D view. */
export function TurnButtons({ map }: { map: Map }) {
  return (
    <>
      <TurnButton map={map} dir={1} label="Rotate left" />
      <TurnButton map={map} dir={-1} label="Rotate right" />
    </>
  )
}
