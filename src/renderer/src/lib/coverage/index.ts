// Range estimator: runs the coverage model (model.ts) in a worker so the map stays responsive, and turns
// its results into map overlays, link margins at any point and point-to-point profiles.
// Ported from map.meshcore.io (src/coverage.js, src/profile-chart.js), MIT License, Copyright (c) 2025 Rastislav Vysoky.
import {
  ANTENNA_TYPES,
  EARTH_RADIUS,
  LORA_SNR_LIMIT,
  computeCoverageGrid,
  computeProfile,
  toWorldPixels,
  type AntennaType,
  type CoverageGridResult,
  type ModelSettings,
  type ProfileResult,
  type Radio,
  type ShadowGrid,
} from './model'

export {
  ANTENNA_TYPES,
  BUILDINGS_MAX_DISTANCE,
  FADE_MARGIN_DB,
  RECEIVER,
  distanceAndBearing,
  getSensitivity,
} from './model'
export type { AntennaType, ProfileResult, Radio, ShadowGrid }

export interface CoverageSettings extends ModelSettings {
  /** share of the rounded hill loss added to the knife edges */
  ridgeRounding: number
}

export const DISTANCES_KM = [40, 120, 250] as const
export const RIDGE_ROUNDING = [
  { value: 0, label: 'Off', title: 'Ridges are knife edges: the most optimistic' },
  { value: 0.25, label: '25%', title: 'A quarter of the rounded hill loss' },
  { value: 0.5, label: '50%', title: 'Half of the rounded hill loss' },
  { value: 1, label: 'Full', title: 'Ridges are rounded hills (ITU-R P.526): the most pessimistic' },
] as const
export const ANTENNA_OPTIONS: Array<{ value: AntennaType; label: string; title: string }> = [
  { value: 'omni', label: 'Omni', title: 'The same in every direction' },
  { value: 'yagi', label: 'Yagi', title: 'Directional, with a back lobe about 15 dB below the front' },
  { value: 'panel', label: 'Panel', title: 'Directional patch antenna, little signal behind it' },
]
export const SLIDERS = {
  txPower: { min: 0, max: 40, step: 1, unit: 'dBm', label: 'TX power' },
  antennaGain: { min: 0, max: 20, step: 0.5, unit: 'dBi', label: 'Antenna gain' },
  antennaHeight: { min: 0, max: 300, step: 1, unit: 'm', label: 'Antenna height' },
  beamWidth: { min: 10, max: 180, step: 5, unit: '°', label: 'Beam width' },
  direction: { min: 0, max: 359, step: 1, unit: '°', label: 'Direction' },
} as const

export const DEFAULT_SETTINGS: CoverageSettings = {
  txPower: 22,
  antennaGain: 2,
  antennaHeight: 10,
  antennaType: 'omni',
  beamWidth: 60,
  direction: 0,
  distanceKm: 40,
  clutter: true,
  ridgeRounding: 0.25,
}

/** MeshCore's default radio settings (EU narrow), used when nothing better is known */
export const DEFAULT_RADIO: Radio = { freq: 869.618, bw: 62.5, sf: 8 }

/** Keeps only known keys with allowed values (settings come back from localStorage). */
export function sanitizeSettings(stored: unknown): CoverageSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>
  const out = { ...DEFAULT_SETTINGS }
  for (const [key, range] of Object.entries(SLIDERS)) {
    const v = s[key]
    if (typeof v === 'number' && v >= range.min && v <= range.max) (out as Record<string, unknown>)[key] = v
  }
  if (DISTANCES_KM.includes(s.distanceKm as 40)) out.distanceKm = s.distanceKm as number
  if (typeof s.clutter === 'boolean') out.clutter = s.clutter
  if (RIDGE_ROUNDING.some((o) => o.value === s.ridgeRounding)) out.ridgeRounding = s.ridgeRounding as number
  if (ANTENNA_OPTIONS.some((o) => o.value === s.antennaType)) out.antennaType = s.antennaType as AntennaType
  return out
}

export function validRadio(r: Partial<Radio> | null | undefined): r is Radio {
  return !!r && Number(r.freq) > 100 && Number(r.bw) > 0 && LORA_SNR_LIMIT[Number(r.sf)] !== undefined
}

/** Link quality of reachable nodes: margin (dB, on top of the fade margin) needed for 3 / 2 / 1 bars */
const LINK_BAR_MARGINS = [20, 10, 0]
export function getLinkBars(margin: number): 0 | 1 | 2 | 3 {
  const index = LINK_BAR_MARGINS.findIndex((min) => margin >= min)
  return (index === -1 ? 0 : LINK_BAR_MARGINS.length - index) as 0 | 1 | 2 | 3
}

/** Bounds ([west, south], [east, north]) of the estimate's circle around a point */
export function getCoverageBounds(lon: number, lat: number, distanceKm: number): [[number, number], [number, number]] {
  const latDelta = ((distanceKm * 1000) / EARTH_RADIUS) * (180 / Math.PI)
  const lonDelta = latDelta / Math.cos((lat * Math.PI) / 180)
  return [
    [lon - lonDelta, Math.max(-85, lat - latDelta)],
    [lon + lonDelta, Math.min(85, lat + latDelta)],
  ]
}

// ---------------------------------------------------------------------------
// Worker

type Pending = { kind: 'coverage' | 'profile'; job: unknown; resolve: (r: never) => void; reject: (e: Error) => void }
let worker: Worker | null = null
let workerFailed = false
let nextJob = 0
const jobs = new Map<number, Pending>()

function runInWorker<T>(kind: Pending['kind'], job: unknown): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data: { id, result, error } }) => {
      const pending = jobs.get(id)
      jobs.delete(id)
      if (error) pending?.reject(new Error(error))
      else pending?.resolve(result as never)
    }
    // the worker couldn't start: compute on the main thread instead
    worker.onerror = (event) => {
      event.preventDefault()
      console.warn('Coverage worker failed, computing on the main thread', event.message)
      workerFailed = true
      worker = null
      for (const [id, pending] of jobs) {
        jobs.delete(id)
        runHere(pending.kind, pending.job).then(pending.resolve as (r: unknown) => void, pending.reject)
      }
    }
  }
  return new Promise<T>((resolve, reject) => {
    const id = ++nextJob
    jobs.set(id, { kind, job, resolve: resolve as (r: never) => void, reject })
    worker!.postMessage({ id, kind, job })
  })
}

// the model is in the main bundle anyway (shared constants): the fallback costs nothing extra
function runHere(kind: Pending['kind'], job: unknown): Promise<unknown> {
  return kind === 'profile' ? computeProfile(job as never) : computeCoverageGrid(job as never)
}

function run<T>(kind: Pending['kind'], job: unknown): Promise<T> {
  if (!workerFailed) {
    try {
      return runInWorker<T>(kind, job)
    } catch (e) {
      // e.g. module workers refused for this origin: compute here from now on
      console.warn('Coverage worker unavailable, computing on the main thread', e)
      workerFailed = true
      worker = null
    }
  }
  return runHere(kind, job) as Promise<T>
}

// ---------------------------------------------------------------------------
// Coverage

export interface CoverageResult {
  /** link margin (dB) at a location, null outside the circle; with clutter: for a handheld among buildings/trees */
  marginAt: (lon: number, lat: number, opts?: { clutter?: boolean }) => number | null
  /** blob: URL of the overlay image, release with releaseCoverage */
  url: string
  coordinates: CoverageGridResult['coordinates']
  lines: { center: [number, number]; radius: number; bearing: number | null }
  shadow: ShadowGrid
  radio: Radio
  incomplete: boolean
  stats: Record<string, number>
}

/** Estimates the coverage of an antenna at lat/lon. */
export async function computeCoverage(lat: number, lon: number, settings: CoverageSettings, radio: Radio): Promise<CoverageResult> {
  const { ridgeRounding, ...model } = settings
  const { grid, shadow, blob, coordinates, incomplete, stats } = await run<CoverageGridResult>('coverage', {
    lat,
    lon,
    settings: model,
    radio,
    rounding: ridgeRounding,
  })
  const { margins, clutter, clutterLosses, left, top, size, worldSize, cx, cy, radius } = grid

  function marginAt(lonAt: number, latAt: number, { clutter: withClutter = true } = {}) {
    const [wx, wy] = toWorldPixels(lonAt, latAt, worldSize)
    const sx = Math.floor(wx) - left
    const sy = Math.floor(wy) - top
    if (Math.hypot(sx - cx, sy - cy) > radius) return null
    // a pixel the rays skipped: the best of its neighbours
    let best = -Infinity
    for (let y = Math.max(0, sy - 1); y <= Math.min(size - 1, sy + 1); y++) {
      for (let x = Math.max(0, sx - 1); x <= Math.min(size - 1, sx + 1); x++) {
        const index = y * size + x
        const margin = withClutter ? margins[index] - clutterLosses[clutter[index]] : margins[index]
        if (x === sx && y === sy && margin > -Infinity) return margin
        best = Math.max(best, margin)
      }
    }
    return best
  }

  return {
    marginAt,
    url: URL.createObjectURL(blob),
    coordinates,
    lines: { center: [lon, lat], radius: settings.distanceKm * 1000, bearing: ANTENNA_TYPES[settings.antennaType] ? settings.direction : null },
    shadow,
    radio,
    incomplete,
    stats,
  }
}

export function releaseCoverage(result: { url: string } | null | undefined) {
  if (result?.url.startsWith('blob:')) URL.revokeObjectURL(result.url)
}

// where two or more sites reach: blue, stronger where more of them do
const OVERLAP_RGB = [37, 99, 235]
const OVERLAP_ALPHA: Record<number, number> = { 2: 0.6, 3: 0.8 }
const OVERLAP_MAX_SIZE = 1024

const mercatorY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2
const latitudeOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI

export interface OverlapResult {
  url: string
  coordinates: CoverageGridResult['coordinates']
  areaKm2: number
}

/** Where two or more estimates reach a handheld (margin ≥ 0 dB); null without overlaps. */
export async function computeOverlap(results: CoverageResult[]): Promise<OverlapResult | null> {
  const boxes = results.map(({ coordinates: [[west, north], [east], [, south]] }) => [west, south, east, north])
  let area: number[] | null = null
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [w1, s1, e1, n1] = boxes[i]
      const [w2, s2, e2, n2] = boxes[j]
      const box = [Math.max(w1, w2), Math.max(s1, s2), Math.min(e1, e2), Math.min(n1, n2)]
      if (box[0] >= box[2] || box[1] >= box[3]) continue
      area = area ? [Math.min(area[0], box[0]), Math.min(area[1], box[1]), Math.max(area[2], box[2]), Math.max(area[3], box[3])] : box
    }
  }
  if (!area) return null

  const [west, south, east, north] = area
  const x0 = (west + 180) / 360
  const x1 = (east + 180) / 360
  const y0 = mercatorY(north)
  const y1 = mercatorY(south)
  const scale = OVERLAP_MAX_SIZE / Math.max(x1 - x0, y1 - y0)
  const width = Math.max(1, Math.round((x1 - x0) * scale))
  const height = Math.max(1, Math.round((y1 - y0) * scale))
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(width, height)
  const pixels = image.data
  let areaM2 = 0
  for (let py = 0; py < height; py++) {
    const lat = latitudeOf(y0 + ((py + 0.5) / height) * (y1 - y0))
    const metersPerPixel = (2 * Math.PI * EARTH_RADIUS * Math.cos((lat * Math.PI) / 180) * (x1 - x0)) / width
    const inRow = results.filter((_, i) => lat >= boxes[i][1] && lat <= boxes[i][3])
    if (inRow.length < 2) continue
    for (let px = 0; px < width; px++) {
      const lon = west + ((px + 0.5) / width) * (east - west)
      let count = 0
      for (const result of inRow) {
        const margin = result.marginAt(lon, lat)
        if (margin !== null && margin >= 0) count++
      }
      if (count < 2) continue
      const i = (py * width + px) * 4
      pixels[i] = OVERLAP_RGB[0]
      pixels[i + 1] = OVERLAP_RGB[1]
      pixels[i + 2] = OVERLAP_RGB[2]
      pixels[i + 3] = Math.round(255 * OVERLAP_ALPHA[Math.min(3, count)])
      areaM2 += metersPerPixel * metersPerPixel
    }
  }
  if (areaM2 === 0) return null
  ctx.putImageData(image, 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return {
    url: URL.createObjectURL(blob),
    coordinates: [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ],
    areaKm2: areaM2 / 1e6,
  }
}

// ---------------------------------------------------------------------------
// Point-to-point profile

export interface LinkEnd {
  lat: number
  lon: number
  height: number
}

/** Terrain profile and link budget between two antennas, TX power and gain from the coverage settings on both ends. */
export function computeLinkProfile(a: LinkEnd, b: LinkEnd, settings: CoverageSettings, radio: Radio): Promise<ProfileResult> {
  return run<ProfileResult>('profile', {
    // both antennas are taken to be aimed at each other (a directional one only adds its gain)
    a: { ...a, gain: settings.antennaGain },
    b: { ...b, gain: settings.antennaGain },
    settings: { txPower: settings.txPower, clutter: settings.clutter },
    radio,
    rounding: settings.ridgeRounding,
  })
}

/** the Fresnel zone counts as clear with 60 % of it free */
export const FRESNEL_CLEAR = 0.6

export interface ProfileSample {
  /** metres from A */
  x: number
  bulge: number
  ground: number
  trees: number
  buildings: number
  estimated: boolean
  /** ground + the higher of trees and buildings */
  top: number
  los: number
  fresnel: number
}

/** Heights along the path (m above sea level, raised by the earth's bulge so the line of sight is straight). */
export function getProfileLines(result: ProfileResult, heightA: number, heightB: number): ProfileSample[] {
  const { elevations, trees, buildings, buildingsEstimated, stepLength, distance, wavelength, refractionK } = result
  const last = elevations.length - 1
  const losA = elevations[0] + heightA
  const losB = elevations[last] + heightB
  const samples: ProfileSample[] = []
  for (let i = 0; i <= last; i++) {
    const x = i * stepLength
    const bulge = (x * (distance - x)) / (2 * refractionK * EARTH_RADIUS)
    const ground = elevations[i] + bulge
    samples.push({
      x,
      bulge,
      ground,
      trees: trees[i],
      buildings: buildings[i],
      estimated: buildingsEstimated[i] === 1,
      top: ground + Math.max(trees[i], buildings[i]),
      los: losA + ((losB - losA) * x) / distance,
      fresnel: Math.sqrt((wavelength * x * (distance - x)) / distance),
    })
  }
  return samples
}

export type ClearanceStatus = 'clear' | 'fresnel' | 'blocked'

/** The least free share of the first Fresnel zone (1 clear, 0 grazing, < 0 blocked) and what it means. */
export function getClearance(samples: ProfileSample[]): { worst: number; status: ClearanceStatus } {
  let worst = Infinity
  for (const { top, los, fresnel } of samples) {
    if (fresnel > 0) worst = Math.min(worst, (los - top) / fresnel)
  }
  const status = worst >= FRESNEL_CLEAR ? 'clear' : worst >= 0 ? 'fresnel' : 'blocked'
  return { worst, status }
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']
export const compassPoint = (bearing: number) => COMPASS[Math.round(bearing / 22.5) % 16]
