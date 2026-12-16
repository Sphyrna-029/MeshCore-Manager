import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NodeIcon } from '@/components/NodeIcon'
import { formatKm, formatSnr, hopNumbers, isPlaced, linkQuality, routeLegs, type LinkQuality, type RoutePath, type RouteStop } from '@/lib/routes'
import { clearRoute, selectRoutePath, useRoute } from '@/store/route'
import { cn } from '@/lib/utils'

export const QUALITY_COLOR: Record<LinkQuality, string> = {
  strong: 'var(--success)',
  fair: 'var(--warning)',
  weak: 'var(--destructive)',
}
const QUALITY_LABEL: Record<LinkQuality, string> = { strong: 'Strong', fair: 'Fair', weak: 'Weak' }

const hopCount = (p: RoutePath) => p.stops.filter((s) => s.hash !== undefined).length

function stopNote(stop: RouteStop): string | null {
  if (stop.hash === undefined) {
    if (stop.outOfRange) return 'Too far from the rest of the route to have sent this. Probably another node, so not drawn'
    if (!stop.node) return null
    if (stop.node.key === 'unknown') return 'Not in your contacts'
    return isPlaced(stop.node) ? null : 'No location shared'
  }
  if (!stop.node && stop.outOfRange) {
    const known = stop.matches === 1 ? 'The one known repeater with this prefix is' : `All ${stop.matches} known repeaters with this prefix are`
    return `${known} too far from the rest of the route to be this hop, so it's probably one you haven't heard`
  }
  if (!stop.node) return 'No known repeater has this prefix'
  if (!isPlaced(stop.node)) return 'No location shared, so the line skips it'
  if (stop.matches > 1) return `${stop.matches} repeaters share this prefix. Shown: the one that makes the shortest route`
  return null
}

/** The route on the map, stop by stop. */
export function RoutePanel({ onFocus }: { onFocus: (lat: number, lon: number) => void }) {
  const view = useRoute((s) => s.view)
  const selected = useRoute((s) => s.selected)
  if (!view) return null
  const path = view.paths[selected] ?? view.paths[0]
  const legs = routeLegs(path)
  const legInto = new Map(legs.map((l) => [l.toIndex, l]))
  const numbers = hopNumbers(path)
  const total = legs.reduce((sum, l) => sum + l.km, 0)
  const hasSnr = view.paths.some((p) => p.stops.some((s) => s.snr !== undefined))
  const uncertain = legs.some((l) => l.uncertain)

  return (
    <section aria-label="Route" className="space-y-4 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{view.title}</h2>
          <p className="text-xs text-muted-foreground">{view.detail}</p>
        </div>
        <Button variant="ghost" size="icon" className="size-7" onClick={clearRoute} aria-label="Close route" title="Close route">
          <X className="size-3.5" />
        </Button>
      </div>

      {view.paths.length > 1 && (
        <div role="radiogroup" aria-label="Copies heard" className="divide-y overflow-hidden rounded-md border text-sm">
          {view.paths.map((p, i) => {
            const last = p.stops[p.stops.length - 1]
            const hops = hopCount(p)
            return (
              <button
                key={i}
                role="radio"
                aria-checked={i === selected}
                onClick={() => selectRoutePath(i)}
                className={cn('flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-accent/60', i === selected && 'bg-secondary font-medium')}
              >
                <span>{p.label}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {hops ? `${hops} ${hops === 1 ? 'hop' : 'hops'}` : 'direct'}
                  {last.snr !== undefined && `, ${formatSnr(last.snr)}`}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <ol className="space-y-1">
        {path.stops.map((stop, i) => {
          const leg = legInto.get(i)
          const note = stopNote(stop)
          const placed = isPlaced(stop.node)
          const quality = stop.snr !== undefined ? linkQuality(stop.snr, view.snrFloor) : null
          const isEnd = stop.hash === undefined
          return (
            <li key={i}>
              <button
                disabled={!placed}
                onClick={() => placed && onFocus(stop.node!.lat!, stop.node!.lon!)}
                className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent/60 disabled:hover:bg-transparent"
              >
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                  {isEnd ? (
                    <NodeIcon type={stop.node?.type ?? 1} className="text-muted-foreground" />
                  ) : (
                    <span
                      className={cn(
                        'flex size-5 items-center justify-center rounded-full border-2 text-[10px] font-semibold',
                        placed ? 'border-primary text-foreground' : 'border-dashed border-muted-foreground text-muted-foreground',
                      )}
                    >
                      {numbers.get(stop.node?.key ?? '') ?? i}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {stop.node?.name ?? (isEnd ? 'Unknown sender' : <span className="font-mono text-xs">{stop.hash}</span>)}
                    {stop.node && stop.hash && <span className="ml-2 font-mono text-xs text-muted-foreground">{stop.hash}</span>}
                  </span>
                  {note && <span className="block text-xs text-muted-foreground">{note}</span>}
                </span>
                {(quality || leg) && (
                  <span className="shrink-0 text-right font-mono text-xs">
                    {quality && (
                      <span className="flex items-center justify-end gap-1.5" title={`${QUALITY_LABEL[quality]}: SNR heard here`}>
                        <svg width="8" height="8" aria-hidden>
                          <circle cx="4" cy="4" r="4" fill={QUALITY_COLOR[quality]} />
                        </svg>
                        {formatSnr(stop.snr!)}
                      </span>
                    )}
                    {leg && <span className="block text-muted-foreground">{formatKm(leg.km)}</span>}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ol>

      {legs.length > 0 && view.kind !== 'trace' && (
        <p className="text-xs text-muted-foreground">{formatKm(total)} along the drawn lines</p>
      )}
      {legs.length === 0 && <p className="text-xs text-muted-foreground">Too few stops on this route have a location to draw it.</p>}

      {(hasSnr || uncertain) && (
        <div className="space-y-1.5 text-xs text-muted-foreground">
          {hasSnr && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {(Object.keys(QUALITY_COLOR) as LinkQuality[]).map((q) => (
                <span key={q} className="flex items-center gap-1.5">
                  <svg width="14" height="4" aria-hidden>
                    <rect width="14" height="4" rx="2" fill={QUALITY_COLOR[q]} />
                  </svg>
                  {QUALITY_LABEL[q]}
                </span>
              ))}
            </div>
          )}
          {hasSnr && (
            <p>
              Rated by how far the SNR is above the {formatSnr(view.snrFloor)} your radio's spreading factor can still decode:
              strong is 10 dB or more, fair 5 to 10 dB.
            </p>
          )}
          {uncertain && <p>Dashed lines pass a hop that can't be placed for certain.</p>}
        </div>
      )}
      {view.note && <p className="text-xs text-muted-foreground">{view.note}</p>}
    </section>
  )
}
