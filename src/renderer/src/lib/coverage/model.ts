// Coverage model, run in a worker (worker.ts): a LoRa link budget over terrain with forests (no buildings).
// Path loss = free space + diffraction over up to three obstacles (Deygout; this also covers a partly
// obstructed Fresnel zone): knife edges, optionally with the extra loss of rounded hills (ITU-R P.526).
// Elevation comes from Mapterhorn terrain tiles (terrarium encoded, 512px, web mercator): bare ground in
// many countries, so forests (OpenStreetMap, from OpenFreeMap's vector tiles) are added on top. Tiles
// Mapterhorn can't serve come from AWS Terrain Tiles (same encoding, 256px, mostly SRTM).
//
// Ported from map.meshcore.io (src/coverage-model.js), MIT License, Copyright (c) 2025 Rastislav Vysoky.
import { readPolygonFeatures, readPolygons, type Ring } from './mvt'

const TERRAIN_TILE_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'
const TERRAIN_TILE_SIZE = 512
// fallback: a 512px tile at zoom z is 2 × 2 of these at zoom z + 1
const FALLBACK_TERRAIN_TILE_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png'
const FALLBACK_TERRAIN_TILE_SIZE = 256
const TERRAIN_MAX_ZOOM = 12
// enough for the largest estimate (~50 tiles), with room for switching between nodes and settings
const TERRAIN_CACHE_TILES = 128
// the terrain zoom is picked per draw distance so the estimate's radius is about this many terrain pixels
const TARGET_RADIUS_PIXELS = 1200

const VECTOR_TILEJSON_URL = 'https://tiles.openfreemap.org/planet'
// forests come with OpenMapTiles' landcover layer from zoom 7 on
const VECTOR_MIN_ZOOM = 7
const VECTOR_MAX_ZOOM = 14
const VECTOR_CACHE_TILES = 32
// Buildings (profile only) from the most detailed vector tiles, heights from OpenStreetMap
const BUILDINGS_ZOOM = 14
const BUILDINGS_CACHE_TILES = 64
const BUILDING_DEFAULT_HEIGHT = 5
// longer paths would need too many tiles (a tile is about 2.4 km × cos(latitude) across)
export const BUILDINGS_MAX_DISTANCE = 30000
// buildings this close to an end are the antenna's own (on the roof or next to it), not obstacles
const BUILDING_CLEARANCE = 10
// Canopy height added to forests; trees get lower up high and stop at the tree line
const FOREST_HEIGHT = 25
const FOREST_FULL_BELOW = 1000
const FOREST_NONE_ABOVE = 2000
// forest counts as clutter around an antenna up to here
const FOREST_CLUTTER_BELOW = 1500
// nodes are usually in a clearing or on a roof: no trees this close to the antenna or the receiver
const FOREST_CLEARANCE = 150

// Clutter around an antenna below the rooftops / treetops (ITU-R P.2108 table 3): suburban 10 m, urban / forest 15 m
const CLUTTER_NONE = 0
const CLUTTER_SUBURBAN = 1
const CLUTTER_URBAN = 2
const CLUTTER_HEIGHTS = [0, 10, 15]
const CLUTTER_STREET_WIDTH = 27
// rounded obstacles: their radius comes from the terrain this far on each side of the top
const OBSTACLE_SPAN = 250
const MAX_OBSTACLE_RADIUS = 20000

/** The other end of the link: a handheld client */
export const RECEIVER = { height: 2, gain: 2 }
const NOISE_FIGURE_DB = 6
/** reserve for fading, clutter and everything else this model doesn't know about */
export const FADE_MARGIN_DB = 10
/** demodulation limit (SNR, dB) per spreading factor (Semtech SX126x) */
export const LORA_SNR_LIMIT: Record<number, number> = { 5: -2.5, 6: -5, 7: -7.5, 8: -10, 9: -12.5, 10: -15, 11: -17.5, 12: -20 }

export const EARTH_RADIUS = 6371008.8
const EARTH_CIRCUMFERENCE = 40075016.686
// radio waves bend a little along the earth: the usual effective earth radius factor
const REFRACTION_K = 4 / 3

/** Signal colour of the coverage image (orange-red; opacity follows the link margin) */
const SIGNAL_RGB = [234, 88, 12]
// radio shadow for the 3D view: cells about this big (m), at most this many across
const SHADOW_CELL_METERS = 150
const SHADOW_MAX_CELLS = 512
/** link margin (dB) shown at full strength; the colour fades from there down to 0 dB */
export const FULL_MARGIN_DB = 45
export const MAX_ALPHA = 0.85
export const MIN_ALPHA = 0.1

export type AntennaType = 'omni' | 'yagi' | 'panel'
// Simplified horizontal antenna patterns: main lobe -12 (angle / beam width)² dB (3GPP TR 36.814), down to
// the side lobe level; a yagi has a back lobe ~15 dB down, a panel a deep flat back. Aimed at the horizon.
export const ANTENNA_TYPES: Record<AntennaType, { sideLobe: number; frontToBack: number } | null> = {
  omni: null,
  yagi: { sideLobe: 20, frontToBack: 15 },
  panel: { sideLobe: 25, frontToBack: 25 },
}

export interface Radio {
  /** MHz */
  freq: number
  /** kHz */
  bw: number
  sf: number
}

export interface ModelSettings {
  txPower: number
  antennaGain: number
  antennaHeight: number
  antennaType: AntennaType
  beamWidth: number
  direction: number
  distanceKm: number
  clutter: boolean
}

export function antennaPatternGain({ antennaType, beamWidth, direction }: Pick<ModelSettings, 'antennaType' | 'beamWidth' | 'direction'>, bearing: number): number {
  const type = ANTENNA_TYPES[antennaType]
  if (!type) return 0
  // 0-180°
  const off = Math.abs(((((bearing - direction) % 360) + 540) % 360) - 180)
  const main = -12 * (off / beamWidth) ** 2
  // the back lobe is a bit wider than the main one
  const back = -type.frontToBack - 12 * ((180 - off) / (beamWidth * 1.5)) ** 2
  return Math.max(main, back, -type.sideLobe)
}

/** Receiver sensitivity (dBm) for LoRa with the given bandwidth (kHz) and spreading factor */
export function getSensitivity({ bw, sf }: Pick<Radio, 'bw' | 'sf'>): number {
  return -174 + 10 * Math.log10(bw * 1000) + NOISE_FIGURE_DB + LORA_SNR_LIMIT[sf]
}

// ---------------------------------------------------------------------------
// Tiles

function cached<T>(cache: Map<string, Promise<T>>, limit: number, key: string, load: () => Promise<T>): Promise<T> {
  let promise = cache.get(key)
  if (!promise) {
    promise = load()
    cache.set(key, promise)
    if (cache.size > limit) cache.delete(cache.keys().next().value!)
    // don't keep failures, the next request can try again
    promise.catch(() => cache.delete(key))
  }
  return promise
}

const tileCache = new Map<string, Promise<Float32Array>>()
const loadTerrainTile = (z: number, x: number, y: number) =>
  cached(tileCache, TERRAIN_CACHE_TILES, `${z}/${x}/${y}`, () => fetchTerrainTile(z, x, y))

async function fetchImage(url: string): Promise<ImageBitmap> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return createImageBitmap(await res.blob())
}

const tileUrl = (template: string, z: number, x: number, y: number) =>
  template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))

/** Elevations (m) of a terrain tile, row by row */
async function fetchTerrainTile(z: number, x: number, y: number): Promise<Float32Array> {
  const canvas = new OffscreenCanvas(TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  try {
    ctx.drawImage(await fetchImage(tileUrl(TERRAIN_TILE_URL, z, x, y)), 0, 0)
  } catch (error) {
    console.warn(`Terrain tile ${z}/${x}/${y} from Mapterhorn failed (${(error as Error).message}), using AWS Terrain Tiles`)
    const quarters = await Promise.all(
      [0, 1, 2, 3].map((i) => fetchImage(tileUrl(FALLBACK_TERRAIN_TILE_URL, z + 1, x * 2 + (i & 1), y * 2 + (i >> 1)))),
    )
    quarters.forEach((bitmap, i) => ctx.drawImage(bitmap, (i & 1) * FALLBACK_TERRAIN_TILE_SIZE, (i >> 1) * FALLBACK_TERRAIN_TILE_SIZE))
  }
  const { data } = ctx.getImageData(0, 0, TERRAIN_TILE_SIZE, TERRAIN_TILE_SIZE)
  // terrarium: elevation = R * 256 + G + B / 256 - 32768
  const elevations = new Float32Array(TERRAIN_TILE_SIZE * TERRAIN_TILE_SIZE)
  for (let i = 0; i < elevations.length; i++) {
    elevations[i] = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768
  }
  return elevations
}

let vectorTileUrl: Promise<string> | null = null

// OpenMapTiles landuse classes counted as buildings (ITU-R P.2108 clutter types). City districts count as
// suburban too, without the open land in them.
const URBAN_LANDUSE = new Set(['commercial', 'industrial', 'retail'])
const SUBURBAN_LANDUSE = new Set(['residential', 'suburb', 'quarter', 'neighbourhood'])
const OPEN_LANDCOVER = new Set(['farmland', 'grass', 'wetland', 'sand', 'rock', 'ice'])

async function fetchVectorTile(z: number, x: number, y: number): Promise<ArrayBuffer> {
  if (!vectorTileUrl) {
    vectorTileUrl = fetch(VECTOR_TILEJSON_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`Vector tiles: HTTP ${res.status}`)
        return res.json()
      })
      .then((tilejson: { tiles: string[] }) => tilejson.tiles[0])
    vectorTileUrl.catch(() => {
      vectorTileUrl = null
    })
  }
  const url = tileUrl(await vectorTileUrl, z, x, y)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Vector tile ${z}/${x}/${y}: HTTP ${res.status}`)
  return res.arrayBuffer()
}

interface LandCoverTile {
  extent: number
  forest: Ring[]
  open: Ring[]
  suburban: Ring[]
  urban: Ring[]
}

const vectorCache = new Map<string, Promise<LandCoverTile>>()
const loadLandCoverTile = (z: number, x: number, y: number) =>
  cached(vectorCache, VECTOR_CACHE_TILES, `${z}/${x}/${y}`, async () => {
    const buffer = await fetchVectorTile(z, x, y)
    const { extent, rings: forest } = readPolygons(buffer, 'landcover', (p) => p.class === 'wood')
    return {
      extent,
      forest,
      open: readPolygons(buffer, 'landcover', (p) => OPEN_LANDCOVER.has(String(p.class))).rings,
      suburban: readPolygons(buffer, 'landuse', (p) => SUBURBAN_LANDUSE.has(String(p.class))).rings,
      urban: readPolygons(buffer, 'landuse', (p) => URBAN_LANDUSE.has(String(p.class))).rings,
    }
  })

interface BuildingsTile {
  extent: number
  buildings: Array<{ height: number; rings: Ring[] }>
}
const buildingsCache = new Map<string, Promise<BuildingsTile>>()
// Tiles merge buildings with the same properties into one feature; outlines drawn in 3D by their parts are left out.
const loadBuildingsTile = (x: number, y: number) =>
  cached(buildingsCache, BUILDINGS_CACHE_TILES, `${x}/${y}`, async () => {
    const { extent, features } = readPolygonFeatures(await fetchVectorTile(BUILDINGS_ZOOM, x, y), 'building', (p) => !p.hide_3d)
    return {
      extent,
      buildings: features.map(({ properties, rings }) => ({
        height: typeof properties.render_height === 'number' ? properties.render_height : BUILDING_DEFAULT_HEIGHT,
        rings,
      })),
    }
  })

interface BuildingSpan {
  from: number
  to: number
  height: number
}

/** Where the line from a to b (BUILDINGS_ZOOM tile units) runs through buildings, as shares of the line. */
async function loadBuildingSpans(ax: number, ay: number, bx: number, by: number) {
  const length = Math.hypot(bx - ax, by - ay)
  // tiles under the line, checked every 1/8 of a tile
  const keys = new Set<string>()
  const checks = Math.ceil(length * 8) + 1
  for (let i = 0; i <= checks; i++) {
    keys.add(`${Math.floor(ax + ((bx - ax) * i) / checks)},${Math.floor(ay + ((by - ay) * i) / checks)}`)
  }
  const across = 2 ** BUILDINGS_ZOOM
  let failed = 0
  const spans: BuildingSpan[] = []
  await Promise.all(
    [...keys].map(async (key) => {
      const [tx, ty] = key.split(',').map(Number)
      if (ty < 0 || ty >= across) return
      let tile: BuildingsTile
      try {
        tile = await loadBuildingsTile(((tx % across) + across) % across, ty)
      } catch (error) {
        console.error(error)
        failed++
        return
      }
      // the line in the tile's coordinates; only its part inside the tile counts
      const { extent } = tile
      const x0 = (ax - tx) * extent
      const y0 = (ay - ty) * extent
      const dx = (bx - ax) * extent
      const dy = (by - ay) * extent
      const [inFrom, inTo] = clipToSquare(x0, y0, dx, dy, extent)
      if (inFrom >= inTo) return
      for (const { height, rings } of tile.buildings) {
        // crossings of the (endless) line with the outlines, even-odd: entering and leaving alternate
        const crossings: number[] = []
        for (const ring of rings) {
          const n = ring.length
          for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
            const px = ring[j] - x0
            const py = ring[j + 1] - y0
            const qx = ring[i] - x0
            const qy = ring[i + 1] - y0
            const sideP = dx * py - dy * px
            const sideQ = dx * qy - dy * qx
            if (sideP > 0 === sideQ > 0) continue
            const ex = qx - px
            const ey = qy - py
            crossings.push((px * ey - py * ex) / (dx * ey - dy * ex))
          }
        }
        crossings.sort((p, q) => p - q)
        for (let i = 0; i + 1 < crossings.length; i += 2) {
          const from = Math.max(crossings[i], inFrom)
          const to = Math.min(crossings[i + 1], inTo)
          if (from < to) spans.push({ from, to, height })
        }
      }
    }),
  )
  return { spans, tiles: keys.size - failed, failed }
}

/** The part of the line (x0, y0) + t (dx, dy), t in [0, 1], inside the square [0, size]² */
function clipToSquare(x0: number, y0: number, dx: number, dy: number, size: number): [number, number] {
  let from = 0
  let to = 1
  for (const [p, d] of [
    [x0, dx],
    [y0, dy],
  ]) {
    if (d === 0) {
      if (p < 0 || p >= size) return [1, 0]
      continue
    }
    const t0 = (0 - p) / d
    const t1 = (size - p) / d
    from = Math.max(from, Math.min(t0, t1))
    to = Math.min(to, Math.max(t0, t1))
  }
  return [from, to]
}

/** Land cover of a square in world pixels at the terrain zoom: forest cover (0-255) and clutter per pixel. */
async function loadLandCover(zoom: number, left: number, top: number, size: number) {
  const vectorZoom = Math.max(VECTOR_MIN_ZOOM, Math.min(VECTOR_MAX_ZOOM, zoom - 1))
  // size of a vector tile in terrain pixels
  const tileSpan = TERRAIN_TILE_SIZE * 2 ** (zoom - vectorZoom)
  const tilesAcross = 2 ** vectorZoom
  const x0 = Math.floor(left / tileSpan)
  const x1 = Math.floor((left + size - 1) / tileSpan)
  const y0 = Math.max(0, Math.floor(top / tileSpan))
  const y1 = Math.min(tilesAcross - 1, Math.floor((top + size - 1) / tileSpan))

  let failed = 0
  const jobs: Array<Promise<PlacedTile | null>> = []
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      jobs.push(
        loadLandCoverTile(vectorZoom, ((tx % tilesAcross) + tilesAcross) % tilesAcross, ty).then(
          (tile) => ({ tile, offsetX: tx * tileSpan - left, offsetY: ty * tileSpan - top }),
          (error) => {
            console.error(error)
            failed++
            return null
          },
        ),
      )
    }
  }
  const tiles = (await Promise.all(jobs)).filter((t): t is PlacedTile => t !== null)
  return { ...rasterizeLandCover(tiles, tileSpan, size), tiles: tiles.length, failed }
}

interface PlacedTile {
  tile: LandCoverTile
  offsetX: number
  offsetY: number
}

/** Land cover of vector tiles on a square raster: forest (0-255) and clutter (CLUTTER_*) per pixel */
function rasterizeLandCover(tiles: PlacedTile[], tileSpan: number, size: number) {
  const canvas = new OffscreenCanvas(size, size)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  // one path per tile and kind: holes (wound the other way) stay empty with the nonzero rule
  function fill(kind: 'forest' | 'open' | 'suburban' | 'urban', colour: string) {
    ctx.fillStyle = colour
    for (const { tile, offsetX, offsetY } of tiles) {
      const scale = tileSpan / tile.extent
      ctx.beginPath()
      for (const ring of tile[kind]) {
        ctx.moveTo(offsetX + ring[0] * scale, offsetY + ring[1] * scale)
        for (let i = 2; i < ring.length; i += 2) ctx.lineTo(offsetX + ring[i] * scale, offsetY + ring[i + 1] * scale)
        ctx.closePath()
      }
      ctx.fill('nonzero')
    }
  }

  fill('forest', '#000')
  let { data } = ctx.getImageData(0, 0, size, size)
  const forest = new Uint8Array(size * size)
  for (let i = 0; i < forest.length; i++) forest[i] = data[i * 4 + 3]

  // urban over suburban (without open land), told apart by the red channel
  ctx.clearRect(0, 0, size, size)
  fill('suburban', 'rgb(100, 0, 0)')
  ctx.globalCompositeOperation = 'destination-out'
  fill('open', '#000')
  ctx.globalCompositeOperation = 'source-over'
  fill('urban', 'rgb(200, 0, 0)')
  ;({ data } = ctx.getImageData(0, 0, size, size))
  const clutter = new Uint8Array(size * size)
  for (let i = 0; i < clutter.length; i++) {
    if (data[i * 4 + 3] >= 128) clutter[i] = data[i * 4] > 150 ? CLUTTER_URBAN : CLUTTER_SUBURBAN
  }
  return { forest, clutter }
}

/** Web mercator: lon/lat to world pixels at a world size */
export function toWorldPixels(lon: number, lat: number, worldSize: number): [number, number] {
  const sinLat = Math.sin((lat * Math.PI) / 180)
  return [((lon + 180) / 360) * worldSize, (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize]
}

function toLngLat(x: number, y: number, worldSize: number): [number, number] {
  const lon = (x / worldSize) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldSize))) * 180) / Math.PI
  return [lon, lat]
}

// ---------------------------------------------------------------------------
// Propagation

/** Knife-edge diffraction loss (dB) for the Fresnel-Kirchhoff parameter v (ITU-R P.526 approximation) */
export function knifeEdgeLoss(v: number): number {
  if (v <= -0.78) return 0
  return 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1)
}

/** Terminal clutter loss (dB) of an antenna at `height` among clutter of `clutterHeight` (ITU-R P.2108 3.1) */
export function clutterLoss(height: number, clutterHeight: number, freqMHz: number): number {
  if (height >= clutterHeight) return 0
  const below = clutterHeight - height
  const angle = (Math.atan(below / CLUTTER_STREET_WIDTH) * 180) / Math.PI
  const v = 0.342 * Math.sqrt(freqMHz / 1000) * Math.sqrt(below * angle)
  return Math.max(0, knifeEdgeLoss(v) - 6.03)
}

type Hull = Float64Array

/** Fresnel-Kirchhoff parameter of hull corner k for the path from (dA, hA) to (dB, hB) */
function edgeParameter(hullD: Hull, hullH: Hull, k: number, dA: number, hA: number, dB: number, hB: number, wavelength: number) {
  const d1 = hullD[k] - dA
  const d2 = dB - hullD[k]
  const h = hullH[k] - hA - ((hB - hA) * d1) / (dB - dA)
  return h * Math.sqrt((2 * (dB - dA)) / (wavelength * d1 * d2))
}

// The terrain profile along the current ray (heights relative to the antenna) for the shape of the
// obstacles, and how much of the rounded obstacle loss to apply (0: knife edges only)
const ray = { profile: new Float64Array(0), metersPerStep: 1, spanSteps: 1, lastStep: 0, rounding: 0 }

/** Extra loss (dB) of a rounded obstacle over a knife edge (ITU-R P.526 4.2, T(m, n)) for hull corner k */
function roundingLoss(hullD: Hull, hullH: Hull, k: number, dA: number, hA: number, dB: number, hB: number, wavelength: number) {
  const d1 = hullD[k] - dA
  const d2 = dB - hullD[k]
  const h = hullH[k] - hA - ((hB - hA) * d1) / (dB - dA)
  if (h <= 0) return 0

  const { profile, metersPerStep, spanSteps, lastStep } = ray
  const step = Math.round(hullD[k] / metersPerStep)
  const left = Math.min(spanSteps, step)
  const right = Math.min(spanSteps, lastStep - step)
  // turning angle over the top (the corner is on the upper hull: never negative)
  let angle = 0
  let span = 0
  if (left > 0) {
    angle += (hullH[k] - profile[step - left]) / (left * metersPerStep)
    span += left * metersPerStep
  }
  if (right > 0) {
    angle += (hullH[k] - profile[step + right]) / (right * metersPerStep)
    span += right * metersPerStep
  }
  if (left === 0 || right === 0) {
    angle *= 2
    span *= 2
  }
  if (span === 0) return 0
  const radius = angle > span / MAX_OBSTACLE_RADIUS ? span / angle : MAX_OBSTACLE_RADIUS

  const scale = Math.cbrt((Math.PI * radius) / wavelength)
  const m = (radius * (d1 + d2)) / (d1 * d2) / scale
  const n = (h * scale * scale) / radius
  const mn = m * n
  const sqrtM = Math.sqrt(m)
  const common = 7.2 * sqrtM + 3.6 * m * sqrtM - 0.8 * m * m
  const loss = mn <= 4 ? common - (2 - 12.5 * n) * m : common - 6 - 20 * Math.log10(mn) - (2 - 17 * n) * m
  return loss > 0 ? loss : 0
}

function obstacleLoss(hullD: Hull, hullH: Hull, k: number, dA: number, hA: number, dB: number, hB: number, wavelength: number) {
  const loss = knifeEdgeLoss(edgeParameter(hullD, hullH, k, dA, hA, dB, hB, wavelength))
  return ray.rounding > 0 ? loss + ray.rounding * roundingLoss(hullD, hullH, k, dA, hA, dB, hB, wavelength) : loss
}

/** The hull corner in [a, b] highest above a line with the given slope (the hull is concave) */
function highestCorner(hullD: Hull, hullH: Hull, a: number, b: number, slope: number) {
  while (a < b) {
    const mid = (a + b) >> 1
    if (hullH[mid + 1] - hullH[mid] <= slope * (hullD[mid + 1] - hullD[mid])) b = mid
    else a = mid + 1
  }
  return a
}

const edges = new Int32Array(3)

/** Diffraction loss (dB) from the antenna (hull corner 0) over the hull (n corners) to a receiver at (d, h) */
function diffractionLoss(hullD: Hull, hullH: Hull, n: number, d: number, h: number, wavelength: number) {
  if (n < 2) return 0
  // the receiver's horizon: the first corner the receiver sees over the following one
  let a = 0
  let b = n - 1
  while (a < b) {
    const mid = (a + b) >> 1
    if ((hullD[mid + 1] - hullD[mid]) * (h - hullH[mid]) - (hullH[mid + 1] - hullH[mid]) * (d - hullD[mid]) >= 0) b = mid
    else a = mid + 1
  }
  const horizon = a
  // clear line of sight: only the corner closest to it can reach into the Fresnel zone
  if (horizon === 0) {
    return obstacleLoss(hullD, hullH, highestCorner(hullD, hullH, 1, n - 1, h / d), 0, 0, d, h, wavelength)
  }

  // obstacles: the antenna's horizon (corner 1), the receiver's and the top of the hull between them
  let count = 0
  edges[count++] = 1
  if (horizon >= 3) {
    edges[count++] = highestCorner(hullD, hullH, 2, horizon - 1, (hullH[horizon] - hullH[1]) / (hullD[horizon] - hullD[1]))
  }
  if (horizon >= 2) edges[count++] = horizon

  // Deygout: the main obstacle for the whole path, then the worst one on each side of it
  let main = 0
  let mainV = -Infinity
  for (let i = 0; i < count; i++) {
    const v = edgeParameter(hullD, hullH, edges[i], 0, 0, d, h, wavelength)
    if (v > mainV) {
      main = i
      mainV = v
    }
  }
  const m = edges[main]
  let loss = obstacleLoss(hullD, hullH, m, 0, 0, d, h, wavelength)
  let left = -1
  let leftV = -Infinity
  let right = -1
  let rightV = -Infinity
  for (let i = 0; i < main; i++) {
    const v = edgeParameter(hullD, hullH, edges[i], 0, 0, hullD[m], hullH[m], wavelength)
    if (v > leftV) {
      left = edges[i]
      leftV = v
    }
  }
  for (let i = main + 1; i < count; i++) {
    const v = edgeParameter(hullD, hullH, edges[i], hullD[m], hullH[m], d, h, wavelength)
    if (v > rightV) {
      right = edges[i]
      rightV = v
    }
  }
  if (left >= 0) loss += obstacleLoss(hullD, hullH, left, 0, 0, hullD[m], hullH[m], wavelength)
  if (right >= 0) loss += obstacleLoss(hullD, hullH, right, hullD[m], hullH[m], d, h, wavelength)
  return loss
}

// ---------------------------------------------------------------------------
// Coverage grid

export interface CoverageJob {
  lat: number
  lon: number
  settings: ModelSettings
  radio: Radio
  /** share of the rounded obstacle loss to add to the knife edges (0..1) */
  rounding: number
}

export interface CoverageGrid {
  margins: Float32Array
  clutter: Uint8Array
  clutterLosses: number[]
  left: number
  top: number
  size: number
  worldSize: number
  cx: number
  cy: number
  radius: number
}

export interface ShadowGrid {
  depth: Float32Array
  ground: Float32Array
  cells: number
  left: number
  top: number
  size: number
  worldSize: number
}

export interface CoverageGridResult {
  grid: CoverageGrid
  shadow: ShadowGrid
  blob: Blob
  /** top left, top right, bottom right, bottom left */
  coordinates: [[number, number], [number, number], [number, number], [number, number]]
  incomplete: boolean
  stats: Record<string, number>
}

/**
 * Loads the terrain around a node and estimates the link margin (dB) from its antenna to a handheld everywhere
 * within the draw distance: rays from the antenna, the upper convex hull of the terrain profile along each, and
 * Deygout diffraction over up to three of its corners.
 */
export async function computeCoverageGrid({ lat, lon, settings, radio, rounding = 0 }: CoverageJob): Promise<CoverageGridResult> {
  const distance = settings.distanceKm * 1000
  const cosLat = Math.cos((lat * Math.PI) / 180)

  const zoom = Math.min(TERRAIN_MAX_ZOOM, Math.round(Math.log2((EARTH_CIRCUMFERENCE * cosLat * TARGET_RADIUS_PIXELS) / (TERRAIN_TILE_SIZE * distance))))
  const worldSize = TERRAIN_TILE_SIZE * 2 ** zoom
  const tilesAcross = 2 ** zoom
  const metersPerPixel = (EARTH_CIRCUMFERENCE * cosLat) / worldSize
  const radius = Math.ceil(distance / metersPerPixel)
  const [ox, oy] = toWorldPixels(lon, lat, worldSize)

  // the square around the node, in world pixels, and the terrain tiles it touches
  const left = Math.floor(ox) - radius
  const top = Math.floor(oy) - radius
  const size = radius * 2 + 1
  const tx0 = Math.floor(left / TERRAIN_TILE_SIZE)
  const ty0 = Math.floor(top / TERRAIN_TILE_SIZE)
  const tx1 = Math.floor((left + size - 1) / TERRAIN_TILE_SIZE)
  const ty1 = Math.floor((top + size - 1) / TERRAIN_TILE_SIZE)

  const started = performance.now()
  const tiles = new Map<string, Float32Array>()
  let failed = 0
  const jobs: Array<Promise<unknown>> = []
  for (let ty = Math.max(0, ty0); ty <= Math.min(tilesAcross - 1, ty1); ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push(
        loadTerrainTile(zoom, ((tx % tilesAcross) + tilesAcross) % tilesAcross, ty).then(
          (tile) => tiles.set(`${tx},${ty}`, tile),
          (error) => {
            console.error(error)
            failed++
          },
        ),
      )
    }
  }
  const landCoverJob = loadLandCover(zoom, left, top, size)
  await Promise.all(jobs)
  if (tiles.size === 0) throw new Error('Terrain data could not be loaded. Check the internet connection.')
  const landCover = await landCoverJob
  const loaded = performance.now()

  // terrain of the whole square in one array (missing tiles: sea level)
  const terrain = new Float32Array(size * size)
  for (const [key, tile] of tiles) {
    const [tx, ty] = key.split(',').map(Number)
    const x0 = Math.max(left, tx * TERRAIN_TILE_SIZE)
    const x1 = Math.min(left + size, (tx + 1) * TERRAIN_TILE_SIZE)
    const y0 = Math.max(top, ty * TERRAIN_TILE_SIZE)
    const y1 = Math.min(top + size, (ty + 1) * TERRAIN_TILE_SIZE)
    for (let y = y0; y < y1; y++) {
      const from = (y - ty * TERRAIN_TILE_SIZE) * TERRAIN_TILE_SIZE + (x0 - tx * TERRAIN_TILE_SIZE)
      terrain.set(tile.subarray(from, from + x1 - x0), (y - top) * size + (x0 - left))
    }
  }

  // link budget: the highest path loss the link can take, keeping the fade margin in reserve
  const sensitivity = getSensitivity(radio)
  let maxPathLoss = settings.txPower + settings.antennaGain + RECEIVER.gain - sensitivity - FADE_MARGIN_DB
  const wavelength = 299.792458 / radio.freq
  const fsplConstant = 20 * Math.log10(radio.freq) + 32.44
  const curvature = 1 / (2 * REFRACTION_K * EARTH_RADIUS)

  const cx = Math.floor(ox) - left
  const cy = Math.floor(oy) - top
  const antenna = terrain[cy * size + cx] + settings.antennaHeight
  const margins = new Float32Array(size * size).fill(-Infinity)

  // clutter type of a terrain pixel: buildings, or forest (as urban)
  const clutterAt = (index: number) =>
    landCover.forest[index] >= 128 && terrain[index] < FOREST_CLUTTER_BELOW ? CLUTTER_URBAN : landCover.clutter[index]
  // clutter loss per clutter type for the receiver, and for the antenna (once)
  const clutterLosses = { receiver: CLUTTER_HEIGHTS.map(() => 0), antenna: 0 }
  if (settings.clutter) {
    clutterLosses.receiver = CLUTTER_HEIGHTS.map((height) => clutterLoss(RECEIVER.height, height, radio.freq))
    clutterLosses.antenna = clutterLoss(settings.antennaHeight, CLUTTER_HEIGHTS[clutterAt(cy * size + cx)], radio.freq)
    maxPathLoss -= clutterLosses.antenna
  }

  // Rays from the antenna, one terrain pixel apart at the edge. Terrain sampled bilinearly with the forest
  // canopy on top; the earth's curvature (with refraction) lowers far terrain. Along each ray the upper convex
  // hull of the profile so far is kept (a stack): its corners are the obstacles. The hull lags
  // FOREST_CLEARANCE behind the receiver, so trees right around it don't count as an obstacle.
  const rays = Math.ceil(2 * Math.PI * radius)
  const hullD = new Float64Array(radius + 1)
  const hullH = new Float64Array(radius + 1)
  const profile = new Float64Array(radius + 1)
  const lag = Math.max(1, Math.ceil(FOREST_CLEARANCE / metersPerPixel))
  const { forest: cover } = landCover
  // radio shadow (3D view): how high above the ground the line of sight from the antenna passes (m), on a coarse grid
  const shadowCells = Math.min(SHADOW_MAX_CELLS, size, Math.ceil((size * metersPerPixel) / SHADOW_CELL_METERS))
  const shadowCell = size / shadowCells
  const shadowDepth = new Float32Array(shadowCells * shadowCells)
  const shadowGround = new Float32Array(shadowCells * shadowCells)
  const shadowCount = new Uint32Array(shadowCells * shadowCells)
  Object.assign(ray, {
    profile,
    metersPerStep: metersPerPixel,
    spanSteps: Math.max(1, Math.round(OBSTACLE_SPAN / metersPerPixel)),
    rounding,
  })
  for (let r = 0; r < rays; r++) {
    const angle = (2 * Math.PI * r) / rays
    const dx = Math.cos(angle)
    const dy = Math.sin(angle)
    // directional antennas: the ray's bearing (web mercator keeps angles; y grows southwards)
    const rayMaxPathLoss = maxPathLoss + antennaPatternGain(settings, ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360)
    hullD[0] = 0
    hullH[0] = 0
    profile[0] = 0
    let n = 1
    for (let step = 1; step <= radius; step++) {
      const fx = cx + dx * step
      const fy = cy + dy * step
      const x0 = Math.min(size - 2, Math.floor(fx))
      const y0 = Math.min(size - 2, Math.floor(fy))
      const wx = fx - x0
      const wy = fy - y0
      const i00 = y0 * size + x0
      const i10 = i00 + 1
      const i01 = i00 + size
      const i11 = i01 + 1
      const w00 = (1 - wx) * (1 - wy)
      const w10 = wx * (1 - wy)
      const w01 = (1 - wx) * wy
      const w11 = wx * wy
      const elevation = terrain[i00] * w00 + terrain[i10] * w10 + terrain[i01] * w01 + terrain[i11] * w11
      const d = step * metersPerPixel
      // terrain height relative to the antenna
      const ground = elevation - d * d * curvature - antenna

      let trees = 0
      const forestCover = cover[i00] * w00 + cover[i10] * w10 + cover[i01] * w01 + cover[i11] * w11
      if (forestCover > 0 && d >= FOREST_CLEARANCE && elevation < FOREST_NONE_ABOVE) {
        trees =
          ((FOREST_HEIGHT * forestCover) / 255) *
          (elevation <= FOREST_FULL_BELOW ? 1 : (FOREST_NONE_ABOVE - elevation) / (FOREST_NONE_ABOVE - FOREST_FULL_BELOW))
      }
      profile[step] = ground + trees

      // add the terrain point `lag` steps back to the hull, dropping the corners it covers
      const p = step - lag
      if (p >= 1) {
        const pd = p * metersPerPixel
        const ph = profile[p]
        while (n >= 2 && (hullD[n - 1] - hullD[n - 2]) * (ph - hullH[n - 2]) - (hullH[n - 1] - hullH[n - 2]) * (pd - hullD[n - 2]) >= 0) n--
        hullD[n] = pd
        hullH[n] = ph
        n++
      }
      ray.lastStep = Math.max(0, p)

      // the line of sight over the steepest obstacle so far (the hull's first corner)
      const lineOfSight = n >= 2 ? (d * hullH[1]) / hullD[1] : -Infinity
      const cell = Math.min(shadowCells - 1, Math.floor(fy / shadowCell)) * shadowCells + Math.min(shadowCells - 1, Math.floor(fx / shadowCell))
      shadowDepth[cell] += Math.max(0, lineOfSight - ground)
      shadowGround[cell] += elevation
      shadowCount[cell]++

      const loss = 20 * Math.log10(d / 1000) + fsplConstant + diffractionLoss(hullD, hullH, n, d, ground + RECEIVER.height, wavelength)
      const margin = rayMaxPathLoss - loss
      const index = Math.round(fy) * size + Math.round(fx)
      if (margin > margins[index]) margins[index] = margin
    }
  }
  margins[cy * size + cx] = maxPathLoss
  for (let i = 0; i < shadowCount.length; i++) {
    const count = shadowCount[i]
    shadowDepth[i] = count ? shadowDepth[i] / count : NaN
    shadowGround[i] = count ? shadowGround[i] / count : NaN
  }
  // clutter type per pixel: the receiver's loss is applied where it's needed (handhelds; nodes on masts are above it)
  const clutter = new Uint8Array(size * size)
  for (let i = 0; i < clutter.length; i++) clutter[i] = clutterAt(i)
  const computed = performance.now()

  // image (for a handheld, with the clutter around it): the signal colour, its opacity following the margin
  const canvas = new OffscreenCanvas(size, size)
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(size, size)
  const pixels = image.data
  for (let i = 0; i < margins.length; i++) {
    const margin = margins[i] - clutterLosses.receiver[clutter[i]]
    if (margin < 0) continue
    const strength = Math.min(1, margin / FULL_MARGIN_DB)
    pixels[i * 4] = SIGNAL_RGB[0]
    pixels[i * 4 + 1] = SIGNAL_RGB[1]
    pixels[i * 4 + 2] = SIGNAL_RGB[2]
    pixels[i * 4 + 3] = Math.round(255 * (MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * strength))
  }
  ctx.putImageData(image, 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })

  return {
    grid: { margins, clutter, clutterLosses: clutterLosses.receiver, left, top, size, worldSize, cx, cy, radius },
    shadow: { depth: shadowDepth, ground: shadowGround, cells: shadowCells, left, top, size, worldSize },
    blob,
    coordinates: [toLngLat(left, top, worldSize), toLngLat(left + size, top, worldSize), toLngLat(left + size, top + size, worldSize), toLngLat(left, top + size, worldSize)],
    incomplete: failed > 0 || landCover.failed > 0,
    stats: {
      zoom,
      metersPerPixel: Math.round(metersPerPixel),
      tiles: tiles.size,
      landCoverTiles: landCover.tiles,
      antennaClutterLoss: Math.round(clutterLosses.antenna * 10) / 10,
      samples: rays * radius,
      loadMs: Math.round(loaded - started),
      computeMs: Math.round(computed - loaded),
      drawMs: Math.round(performance.now() - computed),
    },
  }
}

// ---------------------------------------------------------------------------
// Point-to-point profile

// samples along a profile at most (the terrain zoom is picked for about this resolution)
const PROFILE_MAX_SAMPLES = 4000
const PROFILE_TILE_RASTER = 512
const landCoverRasters = new WeakMap<LandCoverTile, { forest: Uint8Array; clutter: Uint8Array }>()

function getLandCoverRaster(tile: LandCoverTile) {
  let raster = landCoverRasters.get(tile)
  if (!raster) {
    raster = rasterizeLandCover([{ tile, offsetX: 0, offsetY: 0 }], PROFILE_TILE_RASTER, PROFILE_TILE_RASTER)
    landCoverRasters.set(tile, raster)
  }
  return raster
}

const toRadians = (deg: number) => (deg * Math.PI) / 180

/** Great circle distance (m) and initial bearing (degrees) from a to b */
export function distanceAndBearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const φ1 = toRadians(a.lat)
  const φ2 = toRadians(b.lat)
  const Δλ = toRadians(b.lon - a.lon)
  const h = Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2
  const distance = 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)))
  const y = Math.sin(Δλ) * Math.cos(φ2)
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)
  return { distance, bearing: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 }
}

export interface ProfileEnd {
  lat: number
  lon: number
  /** antenna height above ground (m) */
  height: number
  /** antenna gain (dBi) */
  gain: number
}

export interface ProfileJob {
  a: ProfileEnd
  b: ProfileEnd
  settings: Pick<ModelSettings, 'txPower' | 'clutter'>
  radio: Radio
  rounding: number
}

export interface ProfileResult {
  distance: number
  bearing: number
  backBearing: number
  stepLength: number
  elevations: Float32Array
  trees: Float32Array
  buildings: Float32Array
  buildingsEstimated: Uint8Array
  withBuildings: boolean
  wavelength: number
  refractionK: number
  losses: { freeSpace: number; diffraction: number; clutterA: number; clutterB: number; total: number }
  margin: number
  incomplete: boolean
  stats: Record<string, number>
}

/** Terrain profile and link budget between two antennas, with the same model as the coverage estimate. */
export async function computeProfile({ a, b, settings, radio, rounding = 0 }: ProfileJob): Promise<ProfileResult> {
  const { distance, bearing } = distanceAndBearing(a, b)
  const backBearing = distanceAndBearing(b, a).bearing
  if (distance < 1) throw new Error('The two ends are at the same place')
  const cosLat = Math.cos(toRadians((a.lat + b.lat) / 2))

  // terrain resolution: as fine as the data allows, up to PROFILE_MAX_SAMPLES along the path
  const zoom = Math.max(1, Math.min(TERRAIN_MAX_ZOOM, Math.floor(Math.log2((EARTH_CIRCUMFERENCE * cosLat * PROFILE_MAX_SAMPLES) / (TERRAIN_TILE_SIZE * distance)))))
  const worldSize = TERRAIN_TILE_SIZE * 2 ** zoom
  const metersPerPixel = (EARTH_CIRCUMFERENCE * cosLat) / worldSize
  const steps = Math.max(2, Math.ceil(distance / metersPerPixel))
  const stepLength = distance / steps

  // sample positions: a straight line on the (mercator) map, like the line drawn between the points
  const [ax, ay] = toWorldPixels(a.lon, a.lat, worldSize)
  const [bx, by] = toWorldPixels(b.lon, b.lat, worldSize)
  const positions = new Float64Array((steps + 1) * 2)
  for (let i = 0; i <= steps; i++) {
    positions[i * 2] = ax + ((bx - ax) * i) / steps
    positions[i * 2 + 1] = ay + ((by - ay) * i) / steps
  }

  // terrain tiles the line (and its bilinear neighbours) touches
  const tilesAcross = 2 ** zoom
  const wrapX = (tx: number) => ((tx % tilesAcross) + tilesAcross) % tilesAcross
  const terrainKeys = new Set<string>()
  for (let i = 0; i <= steps; i++) {
    const x = positions[i * 2]
    const y = positions[i * 2 + 1]
    for (const dx of [0, 1])
      for (const dy of [0, 1]) {
        const ty = Math.floor((y + dy) / TERRAIN_TILE_SIZE)
        if (ty >= 0 && ty < tilesAcross) terrainKeys.add(`${wrapX(Math.floor((x + dx) / TERRAIN_TILE_SIZE))},${ty}`)
      }
  }
  const vectorZoom = Math.max(VECTOR_MIN_ZOOM, Math.min(VECTOR_MAX_ZOOM, zoom - 1))
  const vectorSpan = TERRAIN_TILE_SIZE * 2 ** (zoom - vectorZoom)
  const vectorAcross = 2 ** vectorZoom
  const vectorKeys = new Set<string>()
  for (let i = 0; i <= steps; i++) {
    const ty = Math.floor(positions[i * 2 + 1] / vectorSpan)
    if (ty >= 0 && ty < vectorAcross) vectorKeys.add(`${((Math.floor(positions[i * 2] / vectorSpan) % vectorAcross) + vectorAcross) % vectorAcross},${ty}`)
  }

  const started = performance.now()
  let failed = 0
  const terrainTiles = new Map<string, Float32Array>()
  const vectorTiles = new Map<string, LandCoverTile>()
  const withBuildings = distance <= BUILDINGS_MAX_DISTANCE
  const buildingsScale = 2 ** BUILDINGS_ZOOM / worldSize
  let buildingSpans: { spans: BuildingSpan[]; tiles: number; failed: number } = { spans: [], tiles: 0, failed: 0 }
  await Promise.all([
    withBuildings &&
      loadBuildingSpans(ax * buildingsScale, ay * buildingsScale, bx * buildingsScale, by * buildingsScale).then((result) => {
        buildingSpans = result
        failed += result.failed
      }),
    ...[...terrainKeys].map((key) => {
      const [tx, ty] = key.split(',').map(Number)
      return loadTerrainTile(zoom, tx, ty).then(
        (tile) => terrainTiles.set(key, tile),
        (error) => {
          console.error(error)
          failed++
        },
      )
    }),
    ...[...vectorKeys].map((key) => {
      const [tx, ty] = key.split(',').map(Number)
      return loadLandCoverTile(vectorZoom, tx, ty).then(
        (tile) => vectorTiles.set(key, tile),
        (error) => {
          console.error(error)
          failed++
        },
      )
    }),
  ])
  if (terrainTiles.size === 0) throw new Error('Terrain data could not be loaded. Check the internet connection.')

  const terrainPixel = (px: number, py: number) => {
    const tile = terrainTiles.get(`${wrapX(Math.floor(px / TERRAIN_TILE_SIZE))},${Math.floor(py / TERRAIN_TILE_SIZE)}`)
    if (!tile) return 0
    const x = ((px % TERRAIN_TILE_SIZE) + TERRAIN_TILE_SIZE) % TERRAIN_TILE_SIZE
    const y = py % TERRAIN_TILE_SIZE
    return tile[y * TERRAIN_TILE_SIZE + x]
  }
  // bilinear, like the coverage estimate
  const elevationAt = (x: number, y: number) => {
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const wx = x - x0
    const wy = y - y0
    return (
      terrainPixel(x0, y0) * (1 - wx) * (1 - wy) +
      terrainPixel(x0 + 1, y0) * wx * (1 - wy) +
      terrainPixel(x0, y0 + 1) * (1 - wx) * wy +
      terrainPixel(x0 + 1, y0 + 1) * wx * wy
    )
  }
  const landCoverAt = (x: number, y: number) => {
    const tx = Math.floor(x / vectorSpan)
    const ty = Math.floor(y / vectorSpan)
    const tile = vectorTiles.get(`${((tx % vectorAcross) + vectorAcross) % vectorAcross},${ty}`)
    if (!tile) return { forest: 0, clutter: CLUTTER_NONE }
    const raster = getLandCoverRaster(tile)
    const scale = PROFILE_TILE_RASTER / vectorSpan
    const rx = Math.min(PROFILE_TILE_RASTER - 1, Math.floor((x - tx * vectorSpan) * scale))
    const ry = Math.min(PROFILE_TILE_RASTER - 1, Math.floor((y - ty * vectorSpan) * scale))
    const index = ry * PROFILE_TILE_RASTER + rx
    return { forest: raster.forest[index], clutter: raster.clutter[index] }
  }
  const loaded = performance.now()

  const elevations = new Float32Array(steps + 1)
  const trees = new Float32Array(steps + 1)
  // highest building at each sample. Shown and used for the line of sight only: as diffracting edges, rooftops
  // would add far more loss than measured; the clutter loss covers them.
  const buildings = new Float32Array(steps + 1)
  const buildingsEstimated = new Uint8Array(steps + 1)
  const clearance = BUILDING_CLEARANCE / distance
  for (const { from, to, height } of buildingSpans.spans) {
    if (from <= clearance || to >= 1 - clearance) continue
    const first = Math.max(0, Math.ceil(from * steps - 0.5))
    const last = Math.min(steps, Math.floor(to * steps + 0.5))
    for (let i = first; i <= last; i++) {
      if (height > buildings[i]) {
        buildings[i] = height
        buildingsEstimated[i] = height === BUILDING_DEFAULT_HEIGHT ? 1 : 0
      }
    }
  }
  const endClutter = [CLUTTER_NONE, CLUTTER_NONE]
  for (let i = 0; i <= steps; i++) {
    const x = positions[i * 2]
    const y = positions[i * 2 + 1]
    const elevation = elevationAt(x, y)
    elevations[i] = elevation
    const { forest, clutter } = landCoverAt(x, y)
    const d = i * stepLength
    if (forest > 0 && d >= FOREST_CLEARANCE && distance - d >= FOREST_CLEARANCE && elevation < FOREST_NONE_ABOVE) {
      trees[i] =
        ((FOREST_HEIGHT * forest) / 255) *
        (elevation <= FOREST_FULL_BELOW ? 1 : (FOREST_NONE_ABOVE - elevation) / (FOREST_NONE_ABOVE - FOREST_FULL_BELOW))
    }
    const clutterType = forest >= 128 && elevation < FOREST_CLUTTER_BELOW ? CLUTTER_URBAN : clutter
    if (i === 0) endClutter[0] = clutterType
    if (i === steps) endClutter[1] = clutterType
  }

  // the coverage model's path loss from a to b: terrain relative to antenna a, lowered by the earth's curvature
  const wavelength = 299.792458 / radio.freq
  const curvature = 1 / (2 * REFRACTION_K * EARTH_RADIUS)
  const antennaA = elevations[0] + a.height
  const profile = new Float64Array(steps + 1)
  for (let i = 0; i <= steps; i++) {
    const d = i * stepLength
    profile[i] = elevations[i] + trees[i] - d * d * curvature - antennaA
  }
  const lag = Math.max(1, Math.ceil(FOREST_CLEARANCE / stepLength))
  const hullD = new Float64Array(steps + 1)
  const hullH = new Float64Array(steps + 1)
  let n = 1
  for (let p = 1; p <= steps - lag; p++) {
    const pd = p * stepLength
    const ph = profile[p]
    while (n >= 2 && (hullD[n - 1] - hullD[n - 2]) * (ph - hullH[n - 2]) - (hullH[n - 1] - hullH[n - 2]) * (pd - hullD[n - 2]) >= 0) n--
    hullD[n] = pd
    hullH[n] = ph
    n++
  }
  Object.assign(ray, {
    profile,
    metersPerStep: stepLength,
    spanSteps: Math.max(1, Math.round(OBSTACLE_SPAN / stepLength)),
    lastStep: Math.max(0, steps - lag),
    rounding,
  })
  const heightB = elevations[steps] + b.height - distance * distance * curvature - antennaA
  const freeSpaceLoss = 20 * Math.log10(distance / 1000) + 20 * Math.log10(radio.freq) + 32.44
  const diffraction = diffractionLoss(hullD, hullH, n, distance, heightB, wavelength)
  const clutter = settings.clutter
    ? [clutterLoss(a.height, CLUTTER_HEIGHTS[endClutter[0]], radio.freq), clutterLoss(b.height, CLUTTER_HEIGHTS[endClutter[1]], radio.freq)]
    : [0, 0]
  const pathLoss = freeSpaceLoss + diffraction + clutter[0] + clutter[1]
  const margin = settings.txPower + a.gain + b.gain - getSensitivity(radio) - FADE_MARGIN_DB - pathLoss

  return {
    distance,
    bearing,
    backBearing,
    stepLength,
    elevations,
    trees,
    buildings,
    buildingsEstimated,
    withBuildings,
    wavelength,
    refractionK: REFRACTION_K,
    losses: { freeSpace: freeSpaceLoss, diffraction, clutterA: clutter[0], clutterB: clutter[1], total: pathLoss },
    margin,
    incomplete: failed > 0,
    stats: {
      zoom,
      samples: steps + 1,
      metersPerSample: Math.round(stepLength),
      terrainTiles: terrainTiles.size,
      landCoverTiles: vectorTiles.size,
      buildingTiles: buildingSpans.tiles,
      buildingSpans: buildingSpans.spans.length,
      loadMs: Math.round(loaded - started),
      computeMs: Math.round(performance.now() - loaded),
    },
  }
}
