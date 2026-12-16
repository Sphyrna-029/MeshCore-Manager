import { useMemo, useState } from 'react'
import { Minus, PanelRightOpen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatSnr } from '@/lib/routes'
import { useMesh, type RxLogItem } from '@/store/mesh'
import { packetRoute, packetTrace, routeContext, showRoute, type PacketTrace, type TrafficKind } from '@/store/route'
import { useSettings } from '@/store/settings'
import { setTraffic, setTrafficMin } from '@/store/traffic'

export const TRAFFIC_COLOR: Record<TrafficKind, string> = {
  message: 'var(--traffic-message)',
  advert: 'var(--traffic-advert)',
  other: 'var(--traffic-other)',
}
const TRAFFIC_LABEL: Record<TrafficKind, string> = { message: 'Messages', advert: 'Adverts', other: 'Other' }
const LIST_SIZE = 40
const WINDOW_MS = 5 * 60_000

function routeText(t: PacketTrace): string {
  if (t.path) {
    const relays = t.path.stops.filter((s) => s.hash !== undefined).map((s) => s.node?.name ?? s.hash!)
    return relays.length ? `via ${relays.join(', ')}` : 'straight from the sender'
  }
  if (t.label === 'Trace') return 'trace'
  if (!t.ahead.length) return 'stored route, last hop'
  return `stored route, next ${t.ahead.join(', ')}`
}

function Swatch({ kind }: { kind: TrafficKind }) {
  return (
    <svg width="14" height="4" className="shrink-0" aria-hidden>
      <rect width="14" height="4" rx="2" fill={TRAFFIC_COLOR[kind]} />
    </svg>
  )
}

/** Packets heard in the last five minutes. */
function useRecentCount(): number {
  const log = useMesh((s) => s.rxLog)
  const cutoff = Date.now() - WINDOW_MS
  return log.filter((i) => i.at >= cutoff).length
}

const packets = (n: number) => `${n} ${n === 1 ? 'packet' : 'packets'}`

/**
 * After a keyboard press, moves focus to the control that replaced the one pressed, once it has rendered. Not after a
 * mouse click, where it would only draw a focus ring.
 */
function focusSoon(pressed: Element, id: string) {
  if (pressed.matches(':focus-visible')) requestAnimationFrame(() => document.getElementById(id)?.focus())
}

/** The minimized traffic list: a button on the map that brings it back. */
export function TrafficButton() {
  const online = useMesh((s) => s.status === 'connected')
  const count = useRecentCount()
  return (
    <Button
      id="traffic-restore"
      size="sm"
      variant="outline"
      className="h-8 bg-card"
      onClick={(e) => {
        setTrafficMin(false)
        focusSoon(e.currentTarget, 'traffic-minimize')
      }}
      title="Show the live traffic list"
    >
      <PanelRightOpen className="size-4" />
      Live traffic
      <span className="font-normal text-muted-foreground">{online ? `${packets(count)} in 5 min` : 'not connected'}</span>
    </Button>
  )
}

/** Packets your radio hears, newest first. Flooded ones open their route on the map. */
export function TrafficPanel() {
  const log = useMesh((s) => s.rxLog)
  const online = useMesh((s) => s.status === 'connected')
  const use24h = useSettings((s) => s.use24h)
  // Rows would shift under the pointer as packets arrive, so the list holds still while you point at it or tab through it.
  const [held, setHeld] = useState<RxLogItem[] | null>(null)
  const [pointer, setPointer] = useState(false)
  const [focus, setFocus] = useState(false)
  const hold = (p: boolean, f: boolean) => {
    setPointer(p)
    setFocus(f)
    setHeld((h) => (p || f ? (h ?? useMesh.getState().rxLog) : null))
  }
  const shown = held ?? log
  const waiting = held ? log.filter((i) => i.id > (held[held.length - 1]?.id ?? 0)).length : 0

  const recent = useMemo(() => {
    const ctx = routeContext()
    return shown
      .slice(-LIST_SIZE)
      .reverse()
      .map((item) => packetTrace(item, ctx))
      .filter((t): t is PacketTrace => !!t)
  }, [shown])
  const lastFive = useRecentCount()
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: !use24h })

  return (
    <section aria-label="Live traffic" className="space-y-4 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Live traffic</h2>
          <p className="text-xs text-muted-foreground">
            {held
              ? `List paused while you point at it${waiting ? `, ${waiting} new` : ''}`
              : online
                ? `${packets(lastFive)} heard in the last 5 minutes`
                : 'Not connected'}
          </p>
        </div>
        <div className="flex">
          <Button
            id="traffic-minimize"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={(e) => {
              setTrafficMin(true)
              focusSoon(e.currentTarget, 'traffic-restore')
            }}
            aria-label="Minimize"
            title="Minimize. Packets still show on the map"
          >
            <Minus className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={() => setTraffic(false)} aria-label="Stop showing traffic" title="Stop showing traffic">
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {(Object.keys(TRAFFIC_COLOR) as TrafficKind[]).map((k) => (
          <span key={k} className="flex items-center gap-1.5">
            <Swatch kind={k} />
            {TRAFFIC_LABEL[k]}
          </span>
        ))}
      </div>

      {recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {online ? 'Waiting for packets. Anything your radio hears shows here and on the map.' : 'Connect a radio to see what it hears.'}
        </p>
      ) : (
        <ol
          aria-label="Recent packets"
          className="-mx-2 space-y-0.5"
          onPointerEnter={() => hold(true, focus)}
          onPointerMove={() => !pointer && hold(true, focus)}
          onPointerLeave={() => hold(false, focus)}
          onFocus={() => hold(pointer, true)}
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && hold(pointer, false)}
        >
          {recent.map((t) => {
            const open = () => {
              const view = packetRoute(t)
              if (view) showRoute(view)
            }
            return (
              <li key={t.id}>
                <button
                  disabled={!t.path}
                  onClick={open}
                  title={t.path ? 'Show route on map' : undefined}
                  className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent/60 disabled:hover:bg-transparent"
                >
                  <span className="mt-[7px]">
                    <Swatch kind={t.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">
                      {t.label}
                      {t.from && <span className="text-muted-foreground"> from {t.from}</span>}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{routeText(t)}</span>
                  </span>
                  <span className="shrink-0 text-right font-mono text-xs">
                    <span className="block text-muted-foreground">{time(t.at)}</span>
                    <span className="block">{formatSnr(t.snr)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      )}

      <p className="text-xs text-muted-foreground">
        Flooded packets are drawn from their sender through each repeater that relayed them. A dashed line passes
        repeaters that can't be placed: unknown, or matching only nodes too far away to be them. Packets on a stored
        route only list the hops still ahead, so they are listed but not drawn.
      </p>
    </section>
  )
}
