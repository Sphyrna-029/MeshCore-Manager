import { Footprints, Loader2, LocateFixed, Minus, X } from 'lucide-react'
import { NodeIcon } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatDuration, relativeTime } from '@/lib/format'
import { OUT_PATH_UNKNOWN } from '@/lib/meshcore/constants'
import { trackStats } from '@/lib/tracks'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'
import { ASK_INTERVALS, setAskInterval, setTrackingMin, stopTracking, useTracking, useTracks } from '@/store/tracking'

const nodes = (n: number) => `${n} ${n === 1 ? 'node' : 'nodes'}`

/** After a keyboard press, moves focus to the control that replaced the one pressed. Not after a mouse click. */
function focusSoon(pressed: Element, id: string) {
  if (pressed.matches(':focus-visible')) requestAnimationFrame(() => document.getElementById(id)?.focus())
}

/** The minimized tracking list: a button on the map that brings it back. */
export function TrackingButton() {
  const count = useTracking((s) => Object.keys(s.nodes).length)
  return (
    <Button
      id="tracking-restore"
      size="sm"
      variant="outline"
      className="h-8 bg-card"
      onClick={(e) => {
        setTrackingMin(false)
        focusSoon(e.currentTarget, 'tracking-minimize')
      }}
      title="Show the tracking list"
    >
      <Footprints className="size-4" />
      Tracking
      <span className="font-normal text-muted-foreground">{nodes(count)}</span>
    </Button>
  )
}

/** Tracked nodes, how recent their positions are, and how often they're asked. */
export function TrackingPanel({ onShow }: { onShow: (key: string) => void }) {
  const tracked = useTracking((s) => s.nodes)
  const intervalMin = useTracking((s) => s.intervalMin)
  const status = useTracking((s) => s.status)
  const contacts = useMesh((s) => s.contacts)
  const online = useMesh((s) => s.status === 'connected')
  const notes = useNotes((s) => s.notes)
  const tracks = useTracks()
  const keys = Object.keys(tracked).sort((a, b) => tracked[a].since - tracked[b].since)
  const nameOf = (key: string) => displayName(key, contacts[key]?.name ?? '', notes) || `Node ${key.slice(0, 8)}`

  return (
    <section aria-label="Tracking" className="space-y-4 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Tracking</h2>
          <p className="text-xs text-muted-foreground">
            {nodes(keys.length)}. {online ? 'Runs while you use the rest of the app.' : 'Paused until the radio connects.'}
          </p>
        </div>
        <Button
          id="tracking-minimize"
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={(e) => {
            setTrackingMin(true)
            focusSoon(e.currentTarget, 'tracking-restore')
          }}
          aria-label="Minimize"
          title="Minimize. Tracking carries on"
        >
          <Minus className="size-3.5" />
        </Button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <label htmlFor="tracking-interval" className="text-sm">
          Ask for positions
        </label>
        <Select value={String(intervalMin)} onValueChange={(v) => setAskInterval(Number(v))}>
          <SelectTrigger id="tracking-interval" size="sm" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ASK_INTERVALS.map((m) => (
              <SelectItem key={m} value={String(m)}>
                {m === 0 ? 'Never, adverts only' : `Every ${m} min`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <ul className="-mx-2 space-y-1">
        {keys.map((key) => {
          const c = contacts[key]
          const points = tracks[key] ?? []
          const last = points[points.length - 1]
          const st = status[key]
          const { km, ms } = trackStats(points)
          const name = nameOf(key)
          const floods = !!c && c.outPathLen === OUT_PATH_UNKNOWN && intervalMin > 0
          return (
            <li key={key} className="rounded-md px-2 py-1.5">
              <div className="flex items-center gap-2">
                {c && <NodeIcon type={c.type} className="shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  disabled={!last}
                  onClick={() => onShow(key)}
                  aria-label={`Show ${name} on the map`}
                  title="Show on the map"
                >
                  <LocateFixed className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  onClick={() => void stopTracking([key], name)}
                  aria-label={`Stop tracking ${name}`}
                  title="Stop tracking"
                >
                  <X className="size-3.5" />
                </Button>
              </div>
              <div className="space-y-0.5 pl-6 text-xs text-muted-foreground">
                <p className="flex items-center gap-1.5">
                  {st?.asking && <Loader2 className="size-3 animate-spin" aria-hidden />}
                  {!c
                    ? 'Not in this radio’s contacts, so it can’t be asked.'
                    : st?.asking
                      ? 'Asking for its position…'
                      : last
                        ? `Last position ${relativeTime(last.until)}${points.length > 1 ? `. ${km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`} in ${formatDuration(ms / 1000)}` : ''}`
                        : 'Waiting for its first position.'}
                </p>
                {st?.problem && !st.asking && <p className="text-warning">{st.problem}</p>}
                {floods && <p>No stored route, so each request floods the whole mesh.</p>}
              </div>
            </li>
          )
        })}
      </ul>

      {keys.length > 1 && (
        <Button size="sm" variant="outline" onClick={() => void stopTracking(keys, nodes(keys.length))}>
          Stop tracking all
        </Button>
      )}

      <p className="text-xs text-muted-foreground">
        Positions come from each node's adverts, and from asking it, which works if it has GPS and shares its location
        with you. Each request uses airtime, so ask less often on a busy mesh.
      </p>
    </section>
  )
}
