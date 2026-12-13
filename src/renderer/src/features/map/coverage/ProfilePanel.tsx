import { useMemo } from 'react'
import { ArrowLeftRight, ArrowRight, Eye, EyeOff, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FADE_MARGIN_DB, SLIDERS, compassPoint, getClearance, getLinkBars, getProfileLines, getSensitivity } from '@/lib/coverage'
import { closeProfile, currentSettings, setProfileHeights, setProfileHover, swapProfileEnds, useCoverage } from '@/store/coverage'
import { cn } from '@/lib/utils'
import { Bars, SliderField, barsLabel } from './controls'
import { ProfileChart } from './ProfileChart'
import { radioText } from './CoveragePanel'

const STATUS = {
  clear: { label: 'Clear line of sight', icon: Eye, className: 'text-success' },
  fresnel: { label: 'Fresnel zone partly blocked', icon: Eye, className: 'text-warning' },
  blocked: { label: 'Line of sight blocked', icon: EyeOff, className: 'text-destructive' },
}

export function ProfilePanel() {
  const profile = useCoverage((s) => s.profile)
  const settings = useCoverage((s) => currentSettings(s))
  const { a, b, heightA, heightB, result, radio, loading, error, hover } = profile

  const view = useMemo(() => {
    if (!result) return null
    const samples = getProfileLines(result, heightA, heightB)
    return { samples, clearance: getClearance(samples), bars: getLinkBars(result.margin) }
  }, [result, heightA, heightB])

  if (!a) return null
  const status = view && STATUS[view.clearance.status]
  const clutter = result ? result.losses.clutterA + result.losses.clutterB : 0

  return (
    <section aria-label="Link profile" className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Link profile</h2>
        {loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Computing" />}
        <div className="ml-auto flex">
          <Button variant="ghost" size="icon" className="size-7" disabled={!b} onClick={swapProfileEnds} aria-label="Swap ends" title="Swap ends">
            <ArrowLeftRight className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={closeProfile} aria-label="Close profile" title="Close profile">
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2 text-sm">
        <EndBadge letter="A" />
        <span className="min-w-0 truncate font-medium">{a.name}</span>
        <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
        {b ? (
          <>
            <EndBadge letter="B" />
            <span className="min-w-0 truncate font-medium">{b.name}</span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">pick the other end</span>
        )}
      </div>
      {!b && <p className="text-xs text-muted-foreground">Right-click the map and choose “Profile to here”, or open a node and choose “Profile to here”.</p>}

      <div className="grid grid-cols-2 gap-4">
        <SliderField {...SLIDERS.antennaHeight} label="A antenna" value={heightA} onChange={(heightA) => setProfileHeights({ heightA })} />
        <SliderField {...SLIDERS.antennaHeight} label="B antenna" value={heightB} onChange={(heightB) => setProfileHeights({ heightB })} />
      </div>

      {view && result && (
        <>
          <ProfileChart samples={view.samples} hover={hover} onHover={setProfileHover} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
            <dt className="text-muted-foreground">Path</dt>
            {status && (
              <dd className={cn('inline-flex items-center gap-1.5 font-medium', status.className)}>
                <status.icon className="size-3.5" aria-hidden />
                {status.label}
              </dd>
            )}
            <dt className="text-muted-foreground">Link margin</dt>
            <dd className="inline-flex items-center gap-1.5">
              <Bars bars={view.bars} className={view.bars >= 3 ? 'text-success' : view.bars === 2 ? 'text-primary' : view.bars === 1 ? 'text-warning' : 'text-destructive'} />
              <span className="font-medium tabular-nums">
                {result.margin >= 0 ? '+' : '−'}
                {Math.abs(result.margin).toFixed(1)} dB
              </span>
              <span className="text-muted-foreground">{view.bars ? barsLabel(view.bars).toLowerCase() : 'no link expected'}</span>
            </dd>
            <dt className="text-muted-foreground">Distance</dt>
            <dd className="tabular-nums">{(result.distance / 1000).toFixed(2)} km</dd>
            <dt className="text-muted-foreground">Bearing</dt>
            <dd className="tabular-nums">
              A→B {result.bearing.toFixed(1)}° {compassPoint(result.bearing)}, B→A {result.backBearing.toFixed(1)}° {compassPoint(result.backBearing)}
            </dd>
            <dt className="text-muted-foreground">Ground</dt>
            <dd className="tabular-nums">
              A {Math.round(result.elevations[0])} m + {heightA} m, B {Math.round(result.elevations[result.elevations.length - 1])} m + {heightB} m
            </dd>
            <dt className="text-muted-foreground">Path loss</dt>
            <dd className="tabular-nums">
              <span className="font-medium">{result.losses.total.toFixed(1)} dB</span>
              <span className="text-muted-foreground">
                {' '}
                ({result.losses.freeSpace.toFixed(1)} free space
                {result.losses.diffraction >= 0.1 && ` + ${result.losses.diffraction.toFixed(1)} terrain`}
                {clutter >= 0.1 && ` + ${clutter.toFixed(1)} clutter`})
              </span>
            </dd>
          </dl>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {radio && radioText(radio)}, {settings.txPower} dBm and {settings.antennaGain} dBi on both ends (coverage settings)
            {settings.antennaType !== 'omni' && ', antennas aimed at each other'}. Receiver sensitivity {radio && Math.round(getSensitivity(radio))} dBm with a {FADE_MARGIN_DB} dB
            fade margin.
            {result.withBuildings && ' Buildings from OpenStreetMap (5 m where the height is unknown) count for the line of sight; the path loss takes them in through clutter only.'}
          </p>
        </>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </section>
  )
}

export function EndBadge({ letter }: { letter: 'A' | 'B' }) {
  return (
    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground" aria-hidden>
      {letter}
    </span>
  )
}
