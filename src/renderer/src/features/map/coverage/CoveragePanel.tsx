import { useEffect, useState } from 'react'
import { ChevronDown, Loader2, MapPin, X } from 'lucide-react'
import { NodeIcon } from '@/components/NodeIcon'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  ANTENNA_OPTIONS,
  ANTENNA_TYPES,
  DISTANCES_KM,
  FADE_MARGIN_DB,
  RECEIVER,
  RIDGE_ROUNDING,
  SLIDERS,
  getSensitivity,
  type CoverageSettings,
} from '@/lib/coverage'
import { FULL_MARGIN_DB, MAX_ALPHA, MIN_ALPHA } from '@/lib/coverage/model'
import { loadPresets, type RadioPreset } from '@/lib/presets'
import { AdvType } from '@/lib/meshcore/constants'
import {
  MAX_SITES,
  activeSite,
  currentRadio,
  currentSettings,
  removeSite,
  selectSite,
  setHighlightOverlaps,
  setRadioSource,
  setShadow3d,
  updateSettings,
  useCoverage,
} from '@/store/coverage'
import { useMesh } from '@/store/mesh'
import { cn } from '@/lib/utils'
import { SHADOW_LEGEND } from '../layers3d'
import { Bars, Field, Segmented, SliderField, barsLabel } from './controls'

const radioKey = (freq: number, bw: number, sf: number) => `${freq}|${bw}|${sf}`
export const radioText = (r: { freq: number; bw: number; sf: number }) => `${r.freq.toFixed(3)} MHz, SF${r.sf}, ${r.bw} kHz`

export function CoveragePanel() {
  const sites = useCoverage((s) => s.sites)
  const activeId = useCoverage((s) => s.activeId)
  const radioSource = useCoverage((s) => s.radioSource)
  const highlightOverlaps = useCoverage((s) => s.highlightOverlaps)
  const overlap = useCoverage((s) => s.overlap)
  const view3d = useCoverage((s) => s.view3d)
  const shadow3d = useCoverage((s) => s.shadow3d)
  const settings = useCoverage((s) => currentSettings(s))
  const site = useCoverage((s) => activeSite(s))
  const contacts = useMesh((s) => s.contacts)
  const selfInfo = useMesh((s) => s.selfInfo)
  const [info, setInfo] = useState(false)
  const [presets, setPresets] = useState<RadioPreset[]>([])

  useEffect(() => {
    void loadPresets().then((r) => setPresets(r.presets))
  }, [])

  const set = (patch: Partial<CoverageSettings>) => updateSettings(patch)
  const radio = site?.result?.radio ?? currentRadio(radioSource)
  const directional = ANTENNA_TYPES[settings.antennaType]
  const presetOptions = presets.map((p) => ({ value: radioKey(p.frequency, p.bandwidth, p.spreadingFactor), label: p.title, radio: { freq: p.frequency, bw: p.bandwidth, sf: p.spreadingFactor } }))
  const known = radioSource === 'device' || presetOptions.some((p) => p.value === radioSource)

  return (
    <section aria-label="Coverage estimate" className="space-y-4 p-4">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Coverage</h2>
        {site?.loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Computing" />}
        <span className="ml-auto text-xs text-muted-foreground">
          {sites.length} of {MAX_SITES} sites
        </span>
      </div>

      <ul className="-mx-1 space-y-0.5" aria-label="Sites">
        {sites.map((s) => {
          const contact = s.key && s.key !== 'self' ? contacts[s.key] : undefined
          return (
            <li key={s.id}>
              <div
                className={cn('group flex items-center gap-2 rounded-md px-1 py-1 text-sm', s.id === activeId ? 'bg-accent' : 'hover:bg-accent/60')}
              >
                <button
                  type="button"
                  onClick={() => selectSite(s.id)}
                  aria-pressed={s.id === activeId}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  title={s.id === activeId ? undefined : 'Select to change its settings'}
                >
                  {contact ? (
                    <NodeIcon type={contact.type} className="text-muted-foreground" />
                  ) : s.key === 'self' ? (
                    <NodeIcon type={AdvType.Chat} className="text-primary" />
                  ) : (
                    <MapPin className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{s.name}</span>
                  {s.loading ? (
                    <Loader2 className="ml-auto size-3.5 shrink-0 animate-spin text-muted-foreground" />
                  ) : s.linkCounts ? (
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{s.linkCounts[1] + s.linkCounts[2] + s.linkCounts[3]} in reach</span>
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => removeSite(s.id)}
                  className="rounded p-0.5 text-muted-foreground opacity-60 hover:bg-background hover:text-foreground group-hover:opacity-100"
                  aria-label={`Remove ${s.name}`}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Right-click the map or open a node to add a site.</p>

      {sites.length > 1 && (
        <div className="flex items-center gap-2">
          <Checkbox id="cov-overlap" checked={highlightOverlaps} onCheckedChange={(v) => setHighlightOverlaps(v === true)} />
          <Label htmlFor="cov-overlap" className="text-xs font-normal">
            Highlight where two or more sites reach
          </Label>
          {highlightOverlaps && overlap && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{Math.round(overlap.areaKm2).toLocaleString()} km²</span>}
        </div>
      )}

      {site && <Legend />}

      {site?.linkCounts && (
        <div className="space-y-1.5">
          <div className="text-xs text-muted-foreground">Nodes in reach of {site.name}</div>
          <div className="flex gap-4 text-xs">
            {([3, 2, 1] as const).map((b) => (
              <span key={b} className="inline-flex items-center gap-1.5">
                <Bars bars={b} className={b === 3 ? 'text-success' : b === 2 ? 'text-primary' : 'text-warning'} />
                <span className="tabular-nums">{site.linkCounts![b]}</span>
                <span className="text-muted-foreground">{barsLabel(b).toLowerCase()}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {site?.error && <p className="text-xs text-destructive">{site.error}</p>}

      <div className="space-y-4 border-t pt-4">
        <div className="space-y-1.5">
          <Label className="text-xs font-normal text-muted-foreground">Radio</Label>
          <Select value={radioSource} onValueChange={setRadioSource}>
            <SelectTrigger className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="device">{selfInfo ? `This radio (${radioText(currentRadio('device'))})` : 'This radio (not connected: EU default)'}</SelectItem>
              {!known && <SelectItem value={radioSource}>{radioText(currentRadio(radioSource))}</SelectItem>}
              {presetOptions.map((p) => (
                <SelectItem key={p.value + p.label} value={p.value}>
                  {p.label} ({radioText(p.radio)})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <SliderField {...SLIDERS.txPower} value={settings.txPower} onChange={(txPower) => set({ txPower })} />
        <Field label="Antenna">
          <Segmented label="Antenna type" value={settings.antennaType} options={ANTENNA_OPTIONS} onChange={(antennaType) => set({ antennaType })} />
        </Field>
        {directional && (
          <>
            <SliderField {...SLIDERS.beamWidth} value={settings.beamWidth} onChange={(beamWidth) => set({ beamWidth })} />
            <SliderField {...SLIDERS.direction} value={settings.direction} onChange={(direction) => set({ direction })} format={(v) => `${v}° ${compass(v)}`} />
          </>
        )}
        <SliderField {...SLIDERS.antennaGain} value={settings.antennaGain} onChange={(antennaGain) => set({ antennaGain })} format={(v) => v.toFixed(1)} />
        <SliderField {...SLIDERS.antennaHeight} label="Antenna height above ground" value={settings.antennaHeight} onChange={(antennaHeight) => set({ antennaHeight })} />
        <Field label="Distance">
          <Segmented
            label="Distance"
            value={settings.distanceKm}
            options={DISTANCES_KM.map((d) => ({ value: d as number, label: `${d} km` }))}
            onChange={(distanceKm) => set({ distanceKm })}
          />
        </Field>
        <Field label="Ridges">
          <Segmented label="Ridge rounding" value={settings.ridgeRounding} options={RIDGE_ROUNDING} onChange={(ridgeRounding) => set({ ridgeRounding })} />
        </Field>
        <Field label="Buildings and forest clutter">
          <Switch checked={settings.clutter} onCheckedChange={(clutter) => set({ clutter })} aria-label="Buildings and forest clutter" />
        </Field>
        {view3d && (
          <Field label="Radio shadow in 3D">
            <Switch checked={shadow3d} onCheckedChange={setShadow3d} aria-label="Radio shadow in 3D" />
          </Field>
        )}
        {view3d && shadow3d && site && <ShadowLegend />}
      </div>

      <div className="border-t pt-3">
        <button type="button" onClick={() => setInfo(!info)} aria-expanded={info} className="flex w-full items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          How the estimate is made
          <ChevronDown className={cn('size-3.5 transition-transform', info && 'rotate-180')} />
        </button>
        {info && (
          <div className="mt-2 space-y-2 text-xs leading-relaxed text-muted-foreground">
            <p>
              LoRa SF{radio.sf}, {radio.bw} kHz at {radio.freq.toFixed(3)} MHz: receiver sensitivity {Math.round(getSensitivity(radio))} dBm with a {FADE_MARGIN_DB} dB fade
              margin, for a handheld with a {RECEIVER.gain} dBi antenna {RECEIVER.height} m above the ground.
            </p>
            <p>
              Path loss is free space plus diffraction over up to three ridges (Deygout, ridges as knife edges
              {settings.ridgeRounding > 0 && `, plus ${settings.ridgeRounding * 100}% of the extra loss of rounded hills`}). Terrain with 25 m forest canopy from OpenStreetMap
              {settings.clutter && '; receivers in built-up areas and forests lose more (ITU-R P.2108 clutter)'}. Repeaters and room servers count as above the clutter.
            </p>
            {directional && (
              <p>
                The {settings.antennaType} antenna has a simplified pattern: {settings.beamWidth}° main lobe (−3 dB at its edges), side lobes {directional.sideLobe} dB down
                {settings.antennaType === 'yagi' && `, back lobe ${directional.frontToBack} dB down`}.
              </p>
            )}
            {view3d && (
              <p>The 3D radio shadow shows how high above the ground a receiver must be to see the antenna (line of sight only, no diffraction).</p>
            )}
            <p>A crude estimate: real coverage depends on things no map knows. Use it to compare sites, not to promise a link.</p>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
          Model from map.meshcore.io by Rastislav Vysoky (MIT). Terrain © Mapterhorn and AWS Terrain Tiles, land cover © OpenStreetMap contributors via OpenFreeMap.
        </p>
      </div>
    </section>
  )
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const compass = (deg: number) => COMPASS[Math.round(deg / 45) % 8]

/** The overlay's opacity follows the link margin above the fade margin. */
function Legend() {
  return (
    <div className="space-y-1">
      <div
        className="h-2 rounded-sm"
        style={{ background: `linear-gradient(to right, rgb(234 88 12 / ${MIN_ALPHA}), rgb(234 88 12 / ${MAX_ALPHA}))` }}
        aria-hidden
      />
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>0 dB</span>
        <span>Link margin for a handheld</span>
        <span>{FULL_MARGIN_DB}+ dB</span>
      </div>
    </div>
  )
}

function ShadowLegend() {
  return (
    <div className="space-y-1">
      <div
        className="h-2 rounded-sm"
        style={{ background: `linear-gradient(to right, ${SHADOW_LEGEND.map((s) => s.color).join(', ')})` }}
        aria-hidden
      />
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        {SHADOW_LEGEND.map((s, i) => (
          <span key={s.depth}>
            {s.depth} m{i === SHADOW_LEGEND.length - 1 ? '+' : ''}
          </span>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">Height needed to see the antenna</p>
    </div>
  )
}
