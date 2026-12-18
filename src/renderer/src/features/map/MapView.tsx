import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as maplibregl from 'maplibre-gl'
import type { GeoJSONSource, ImageSource, RasterDEMSourceSpecification, SkySpecification, StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Feature, FeatureCollection } from 'geojson'
import { Activity, Crosshair, List, MessagesSquare, Mountain, Radar } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useIsDark } from '@/hooks/useTheme'
import { useIsMobile } from '@/hooks/useIsMobile'
import { AdvType, AdvTypeName } from '@/lib/meshcore/constants'
import type { Contact } from '@/lib/meshcore/types'
import { contactConv, errorText, refreshSelf, requireClient } from '@/lib/session'
import { formatClock, formatCoord, formatDay, hasLocation, relativeTime } from '@/lib/format'
import { EARTH_RADIUS } from '@/lib/coverage/model'
import { getProfileLines } from '@/lib/coverage'
import { activeSite, addProfileEnd, addSite, linkTo, setProfileStart, setView3d, useCoverage, type MapEnd } from '@/store/coverage'
import { useMesh } from '@/store/mesh'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'
import { CoveragePanel } from './coverage/CoveragePanel'
import { ProfilePanel } from './coverage/ProfilePanel'
import { barsLabel } from './coverage/controls'
import { createCoverage3d, createProfile3d } from './layers3d'
import { RoutePanel } from './RoutePanel'
import { hopNumbers, isPlaced, legLabel, linkQuality, routeLegs } from '@/lib/routes'
import { contactRoute, hasStoredRoute, showRoute, traceOf, useRoute } from '@/store/route'
import { setTraffic, useTraffic } from '@/store/traffic'
import { displayName, useNotes } from '@/store/notes'
import { clashesFor } from '@/store/clashes'
import { otherNames } from '@/lib/prefixes'
import { TrafficButton, TrafficPanel } from './TrafficPanel'
import { TrackingButton, TrackingPanel } from './TrackingPanel'
import { isTracked, startTracking, stopTracking, useTracking, useTracks } from '@/store/tracking'
import { useSettings } from '@/store/settings'
import type { TrackPoint } from '@/lib/db'
import { TRAIL_MS, createTraffic, type TrafficLayer } from './traffic'
import { selectChatMessage, setChatMap, useChatMap } from '@/store/chatMap'
import { ChatMapButton, ChatMapPanel, bubbleText } from './ChatMapPanel'
import { createChatBubbles } from './chatBubbles'
import { createNodeMarks, type NodeMark, type NodeMarks } from './nodeMarks'
import { useChatMapData } from './useChatMapData'
import { ControlSlot, TurnButtons } from './TurnButtons'
import { Legend, NodeFinder, NodeSheet, type NodePick } from './NodeFinder'
import { addHeardContact } from '../contacts/importLinks'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// MapLibre only derives its worker URL when served over http(s); the packaged app loads from file://.
maplibregl.setWorkerUrl(workerUrl)

const STYLE_URL = (dark: boolean) => `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'liberty'}`

/** Used when the tile server can't be reached (offline mesh use): nodes still plot on a plain background. */
const offlineStyle = (dark: boolean): StyleSpecification => ({
  version: 8,
  glyphs: undefined,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': dark ? '#202326' : '#f1f5f9' } }],
})

// 3D view: terrain from Mapterhorn under the map, hill shading and haze towards the horizon
const TERRAIN_SOURCE = 'terrain-3d'
const HILLSHADE_SOURCE = 'hillshade-3d'
const TERRAIN_SPEC: RasterDEMSourceSpecification = {
  type: 'raster-dem',
  tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
  encoding: 'terrarium',
  tileSize: 512,
  maxzoom: 12,
  attribution: 'Elevation <a href="https://mapterhorn.com/attribution" target="_blank">© Mapterhorn</a>',
}
const EXAGGERATION = 1.5
const PITCH_3D = 60
const MAX_PITCH_3D = 80
const SKY: Record<'light' | 'dark', SkySpecification> = {
  light: {
    'sky-color': '#8fc1ea',
    'horizon-color': '#e4eef6',
    'fog-color': '#e4eef6',
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.7,
    'atmosphere-blend': 0.6,
  },
  dark: {
    'sky-color': '#141618',
    'horizon-color': '#31363b',
    'fog-color': '#202326',
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.7,
    'atmosphere-blend': 0.4,
  },
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

/** Each tracked node's trail, a dot per place it was seen, and its newest position, which stands in for its marker. */
function trackFeatures(tracks: Record<string, TrackPoint[]>, nameOf: (key: string) => string, typeOf: (key: string) => number): FeatureCollection {
  const features: Feature[] = []
  for (const [key, points] of Object.entries(tracks)) {
    if (!points.length) continue
    if (points.length > 1) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) }, properties: { key } })
    }
    points.forEach((p, i) => {
      const head = i === points.length - 1
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: { key, role: head ? 'head' : 'fix', at: p.at, until: p.until, source: p.source, ...(head ? { name: nameOf(key), type: typeOf(key) } : {}) },
      })
    })
  }
  return { type: 'FeatureCollection', features }
}

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** Point `distance` metres from lon/lat along `bearing` degrees (great circle). */
function destination(lon: number, lat: number, bearing: number, distance: number): [number, number] {
  const δ = distance / EARTH_RADIUS
  const θ = (bearing * Math.PI) / 180
  const φ1 = (lat * Math.PI) / 180
  const λ1 = (lon * Math.PI) / 180
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ))
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2))
  return [(λ2 * 180) / Math.PI, (φ2 * 180) / Math.PI]
}

/** A point part way (0-1) along the straight map line from a to b (the profile samples follow it). */
function alongMercator(a: MapEnd, b: MapEnd, share: number): [number, number] {
  const ma = maplibregl.MercatorCoordinate.fromLngLat([a.lon, a.lat])
  const mb = maplibregl.MercatorCoordinate.fromLngLat([b.lon, b.lat])
  const p = new maplibregl.MercatorCoordinate(ma.x + (mb.x - ma.x) * share, ma.y + (mb.y - ma.y) * share).toLngLat()
  return [p.lng, p.lat]
}

/** Bottom-most layer of ours or the base map's labels: hill shading goes under it. */
function firstOverlayLayer(m: maplibregl.Map) {
  return m.getStyle().layers.find((l) => l.type === 'symbol' || l.id.startsWith('coverage-') || l.id === 'nodes-circle')?.id
}

function apply3dLayers(m: maplibregl.Map, on: boolean, dark: boolean) {
  if (on) {
    if (!m.getSource(TERRAIN_SOURCE)) m.addSource(TERRAIN_SOURCE, TERRAIN_SPEC)
    // a separate source for the shading: MapLibre renders terrain and hillshade better from their own
    if (!m.getSource(HILLSHADE_SOURCE)) m.addSource(HILLSHADE_SOURCE, TERRAIN_SPEC)
    if (!m.getLayer('hillshade-3d')) {
      m.addLayer(
        { id: 'hillshade-3d', type: 'hillshade', source: HILLSHADE_SOURCE, paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': 'rgba(0, 0, 0, 0.5)' } },
        firstOverlayLayer(m),
      )
    }
    m.setTerrain({ source: TERRAIN_SOURCE, exaggeration: EXAGGERATION })
    m.setSky(SKY[dark ? 'dark' : 'light'])
  } else {
    m.setTerrain(null)
    if (m.getLayer('hillshade-3d')) m.removeLayer('hillshade-3d')
    m.setSky({})
  }
}

/** Coverage images (one per site, and where they overlap) and the estimates' edge/direction lines. */
function syncCoverage(m: maplibregl.Map, shown: Map<string, string>) {
  if (!m.getLayer('coverage-lines')) return
  const { sites, activeId, overlap, highlightOverlaps } = useCoverage.getState()
  const wanted = new Map<string, { url: string; coordinates: [number, number][]; opacity: number }>()
  const dimForOverlap = highlightOverlaps && !!overlap
  for (const site of sites) {
    if (!site.result) continue
    wanted.set(`coverage-${site.id}`, {
      url: site.result.url,
      coordinates: site.result.coordinates,
      opacity: dimForOverlap ? 0.35 : site.id === activeId || sites.length === 1 ? 1 : 0.55,
    })
  }
  if (overlap && highlightOverlaps) wanted.set('coverage-overlap', { url: overlap.url, coordinates: overlap.coordinates, opacity: 1 })

  for (const id of [...shown.keys()]) {
    if (wanted.has(id)) continue
    if (m.getLayer(id)) m.removeLayer(id)
    if (m.getSource(id)) m.removeSource(id)
    shown.delete(id)
  }
  for (const [id, image] of wanted) {
    const coordinates = image.coordinates as [[number, number], [number, number], [number, number], [number, number]]
    const source = m.getSource(id) as ImageSource | undefined
    if (!source) {
      m.addSource(id, { type: 'image', url: image.url, coordinates })
      // the overlap above the site images; all of them under the lines and nodes
      const before = id === 'coverage-overlap' || !m.getLayer('coverage-overlap') ? 'coverage-lines' : 'coverage-overlap'
      m.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0, 'raster-opacity': image.opacity } }, before)
    } else {
      if (shown.get(id) !== image.url) source.updateImage({ url: image.url, coordinates })
      m.setPaintProperty(id, 'raster-opacity', image.opacity)
    }
    shown.set(id, image.url)
  }

  const features: Feature[] = []
  for (const site of sites) {
    if (!site.result) continue
    const { center, radius, bearing } = site.result.lines
    const ring = Array.from({ length: 129 }, (_, i) => destination(center[0], center[1], (i * 360) / 128, radius))
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: ring }, properties: { active: site.id === activeId } })
    if (bearing !== null) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [center, destination(center[0], center[1], bearing, radius)] },
        properties: { active: site.id === activeId },
      })
    }
  }
  ;(m.getSource('coverage-lines') as GeoJSONSource).setData({ type: 'FeatureCollection', features })
}

/** Picked-point sites and the profile's ends and line. */
function syncPlanning(m: maplibregl.Map) {
  const src = m.getSource('planning') as GeoJSONSource | undefined
  if (!src) return
  const { sites, profile, activeId, view3d } = useCoverage.getState()
  const features: Feature[] = []
  for (const site of sites) {
    if (site.key) continue
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [site.lon, site.lat] }, properties: { kind: 'site', label: '', active: site.id === activeId } })
  }
  const { a, b } = profile
  if (a && b) {
    const coordinates = [[a.lon, a.lat], ...Array.from({ length: 31 }, (_, i) => alongMercator(a, b, (i + 1) / 32)), [b.lon, b.lat]]
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { kind: 'line' } })
  }
  if (a) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [a.lon, a.lat] }, properties: { kind: 'end', label: 'A' } })
  if (b) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [b.lon, b.lat] }, properties: { kind: 'end', label: 'B' } })
  src.setData({ type: 'FeatureCollection', features })
  // the line on the ground fades in the 3D view, where the line of sight is drawn through the air
  if (m.getLayer('planning-line')) m.setPaintProperty('planning-line', 'line-opacity', view3d && profile.result ? 0.35 : 1)

  const hover = m.getSource('planning-hover') as GeoJSONSource | undefined
  const r = profile.result
  if (hover && r && a && b && profile.hover !== null) {
    const share = (profile.hover * r.stepLength) / r.distance
    hover.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: alongMercator(a, b, share) }, properties: {} }] })
  } else hover?.setData(EMPTY)
}

/** A filled arrowhead pointing along +x, outlined so it reads on top of a line of the same colour. */
function arrowImage(fill: string, outline: string): ImageData {
  const size = 36
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  g.beginPath()
  g.moveTo(8, 7)
  g.lineTo(29, 18)
  g.lineTo(8, 29)
  g.lineTo(13, 18)
  g.closePath()
  g.lineJoin = 'round'
  g.lineWidth = 5
  g.strokeStyle = outline
  g.stroke()
  g.fillStyle = fill
  g.fill()
  return g.getImageData(0, 0, size, size)
}

/** The route from the route store: legs coloured by SNR where known, dashed where a hop can't be placed for certain. */
function syncRoute(m: maplibregl.Map) {
  const src = m.getSource('route') as GeoJSONSource | undefined
  if (!src) return
  const { view, selected } = useRoute.getState()
  if (!view) return src.setData(EMPTY)
  const features: Feature[] = []
  view.paths.forEach((path, i) => {
    const primary = i === selected
    for (const leg of routeLegs(path)) {
      const snrs = [leg.snr, leg.back].filter((v): v is number => v !== undefined)
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[leg.from.lon!, leg.from.lat!], [leg.to.lon!, leg.to.lat!]] },
        properties: {
          kind: 'leg',
          primary,
          sort: primary ? 1 : 0,
          quality: snrs.length ? linkQuality(Math.min(...snrs), view.snrFloor) : 'none',
          dashed: leg.uncertain,
          oneWay: !leg.both,
          label: primary ? legLabel(leg) : '',
        },
      })
    }
    if (!primary) return
    const numbers = hopNumbers(path)
    const seen = new Set<string>()
    for (const stop of path.stops) {
      if (!isPlaced(stop.node) || seen.has(stop.node.key)) continue
      seen.add(stop.node.key)
      const n = numbers.get(stop.node.key)
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [stop.node.lon, stop.node.lat] },
        properties: { kind: 'stop', end: n === undefined, number: n === undefined ? '' : String(n) },
      })
    }
  })
  src.setData({ type: 'FeatureCollection', features })
}

export function MapView() {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const popup = useRef<maplibregl.Popup | null>(null)
  const shownImages = useRef(new Map<string, string>())
  const layers3d = useRef<{ profile: ReturnType<typeof createProfile3d>; coverage: ReturnType<typeof createCoverage3d> } | null>(null)
  const pointNo = useRef(1)
  const [ready, setReady] = useState(false)
  const [offline, setOffline] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; lng: number; lat: number } | null>(null)
  const mobile = useIsMobile()
  /** Phones: the node list covers the map while open. */
  const [listOpen, setListOpen] = useState(false)
  const dark = useIsDark()
  const contacts = useMesh((s) => s.contacts)
  const discovered = useMesh((s) => s.discovered)
  const self = useMesh((s) => s.selfInfo)
  const online = useMesh((s) => s.status === 'connected')
  const focusKey = useUi((s) => s.detailKey)
  const sites = useCoverage((s) => s.sites)
  const activeId = useCoverage((s) => s.activeId)
  const overlap = useCoverage((s) => s.overlap)
  const highlightOverlaps = useCoverage((s) => s.highlightOverlaps)
  const profile = useCoverage((s) => s.profile)
  const view3d = useCoverage((s) => s.view3d)
  const shadow3d = useCoverage((s) => s.shadow3d)
  const fit = useCoverage((s) => s.fit)
  const shadow = useCoverage((s) => activeSite(s)?.result?.shadow ?? null)
  const route = useRoute((s) => s.view)
  const routeSelected = useRoute((s) => s.selected)
  const routeNonce = useRoute((s) => s.nonce)
  const trafficOn = useTraffic((s) => s.on)
  const trafficMin = useTraffic((s) => s.min)
  const trafficList = trafficOn && !trafficMin
  const trackedNodes = useTracking((s) => s.nodes)
  const trackedCount = Object.keys(trackedNodes).length
  const trackingMin = useTracking((s) => s.min)
  const trackingList = trackedCount > 0 && !trackingMin
  const chatOn = useChatMap((s) => s.on)
  const chatMin = useChatMap((s) => s.min)
  const chatPlaying = useChatMap((s) => s.playing)
  const chatList = chatOn && !chatMin
  /** A tool panel is open: a column on the right, or a sheet over the map on a phone. */
  const docked = sites.length > 0 || !!profile.a || !!route || trafficList || trackingList || chatList
  const tracks = useTracks()
  const chat = useChatMapData(chatOn, tracks)
  const chatBubbles = useRef<ReturnType<typeof createChatBubbles> | null>(null)
  const use24h = useSettings((s) => s.use24h)
  const notes = useNotes((s) => s.notes)
  const traffic = useRef<TrafficLayer | null>(null)
  const nodeMarks = useRef<NodeMarks | null>(null)

  const located = useMemo(() => Object.values(contacts).filter((c) => hasLocation(c.lat, c.lon)), [contacts])
  /** Some node heard advertising but not in contacts is drawn (hollow), so the legend explains those. */
  const anyHeard = useMemo(
    () => Object.entries(discovered).some(([key, d]) => !contacts[key] && hasLocation(d.contact.lat, d.contact.lon)),
    [discovered, contacts],
  )

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    const start = self && hasLocation(self.lat, self.lon) ? [self.lon, self.lat] : located[0] ? [located[0].lon, located[0].lat] : [0, 20]
    const is3d = useCoverage.getState().view3d
    const m = new maplibregl.Map({
      container: container.current,
      style: STYLE_URL(dark),
      center: start as [number, number],
      zoom: self && hasLocation(self.lat, self.lon) ? 10 : located.length ? 8 : 1.5,
      pitch: is3d ? PITCH_3D : 0,
      maxPitch: is3d ? MAX_PITCH_3D : 60,
      attributionControl: { compact: true },
    })
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')
    let fellBack = false
    m.on('error', (e) => {
      const msg = String(e.error?.message)
      // terrain tiles missing over the sea are expected
      if (/\b404\b.*tiles\.mapterhorn\.com/.test(msg)) return
      // A style that never loads means no network; switch to the plain fallback once.
      const network = (e.error as Error | undefined)?.name === 'AJAXError' || /Failed to fetch|NetworkError|ERR_INTERNET|ERR_NAME/i.test(msg)
      if (!fellBack && !m.isStyleLoaded() && network) {
        fellBack = true
        setOffline(true)
        m.setStyle(offlineStyle(dark))
      }
    })
    m.on('style.load', () => {
      addLayers(m)
      shownImages.current.clear()
      syncCoverage(m, shownImages.current)
      syncPlanning(m)
      syncRoute(m)
      apply3dLayers(m, useCoverage.getState().view3d, document.documentElement.classList.contains('dark'))
      setReady(true)
    })
    // after the handler above, so their layers go in among ours
    const is3dNow = () => useCoverage.getState().view3d
    layers3d.current = { coverage: createCoverage3d(m, is3dNow, 'planning-line'), profile: createProfile3d(m, is3dNow, 'planning-points') }
    traffic.current = createTraffic(m)
    nodeMarks.current = createNodeMarks(m, 'nodes')
    chatBubbles.current = createChatBubbles(m, selectChatMessage)
    m.on('contextmenu', (e) => setMenu({ x: e.point.x, y: e.point.y, lng: e.lngLat.lng, lat: e.lngLat.lat }))
    m.on('click', () => setMenu(null))
    m.on('movestart', () => setMenu(null))
    m.on('click', 'nodes-circle', (e) => {
      const f = e.features?.[0]
      if (f) showPopup(m, f.properties.key as string)
    })
    m.on('click', 'self-circle', () => showSelfPopup(m))
    m.on('click', 'tracks-head', (e) => {
      const f = e.features?.[0]
      if (f?.geometry.type === 'Point') showPopup(m, f.properties.key as string, f.geometry.coordinates as [number, number])
    })
    m.on('click', 'tracks-points', (e) => {
      // The newest position sits on top and has its own popup.
      if (m.queryRenderedFeatures(e.point, { layers: ['tracks-head'] }).length) return
      const f = e.features?.[0]
      if (f?.geometry.type === 'Point') showFixPopup(m, f.properties as unknown as TrackPoint, f.geometry.coordinates as [number, number])
    })
    for (const layer of ['nodes-circle', 'self-circle', 'tracks-head', 'tracks-points']) {
      m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'))
      m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''))
    }
    map.current = m
    return () => {
      traffic.current?.destroy()
      traffic.current = null
      chatBubbles.current?.destroy()
      chatBubbles.current = null
      nodeMarks.current?.destroy()
      nodeMarks.current = null
      m.remove()
      map.current = null
      layers3d.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Swap base style when the theme changes (not on mount); layers are re-added on style.load.
  const shownDark = useRef(dark)
  useEffect(() => {
    const m = map.current
    if (!m || shownDark.current === dark) return
    shownDark.current = dark
    setReady(false)
    m.setStyle(offline ? offlineStyle(dark) : STYLE_URL(dark))
  }, [dark])

  // Keep the node markers in step: contacts, and nodes heard advertising but not added (routes and traffic pass through
  // those too). A tracked node's trail stands in for its marker. With estimates, nodes out of reach are dimmed.
  useEffect(() => {
    const marks = nodeMarks.current
    if (!marks || !ready) return
    const estimating = sites.some((s) => s.result)
    const siteKeys = new Set(sites.map((s) => s.key))
    const next = new Map<string, NodeMark>()
    const add = (key: string, c: Contact, heard: boolean) => {
      if (!hasLocation(c.lat, c.lon)) return
      const reach = !estimating || siteKeys.has(key) ? -1 : (linkTo(c.lat, c.lon, c.type, key)?.bars ?? 0)
      next.set(key, { lon: c.lon, lat: c.lat, props: { key, name: displayName(key, c.name, notes), type: c.type, reach, heard } })
    }
    for (const [key, c] of Object.entries(contacts)) if (!tracks[key]?.length) add(key, c, false)
    for (const [key, d] of Object.entries(discovered)) if (!contacts[key]) add(key, d.contact, true)
    marks.set(next)
  }, [contacts, discovered, ready, sites, notes, tracks])

  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    ;(m.getSource('self') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features:
        self && hasLocation(self.lat, self.lon)
          ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [self.lon, self.lat] }, properties: { name: self.name } }]
          : [],
    })
  }, [self, ready])

  // Tracks of followed nodes. Contacts change with every advert heard, so they're only redrawn when a trail or the
  // name on one changed.
  const shownTracks = useRef<{ source?: GeoJSONSource; json?: string }>({})
  useEffect(() => {
    const src = ready ? (map.current?.getSource('tracks') as GeoJSONSource | undefined) : undefined
    if (!src) return
    const nameOf = (key: string) => displayName(key, contacts[key]?.name ?? '', notes) || `Node ${key.slice(0, 8)}`
    const data = trackFeatures(tracks, nameOf, (key) => contacts[key]?.type ?? AdvType.Chat)
    const json = JSON.stringify(data)
    if (shownTracks.current.source === src && shownTracks.current.json === json) return
    shownTracks.current = { source: src, json }
    void src.setData(data)
  }, [tracks, contacts, notes, ready])

  // Coverage images, lines and planning marks.
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    syncCoverage(m, shownImages.current)
  }, [sites, activeId, overlap, highlightOverlaps, ready])

  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    syncPlanning(m)
  }, [sites, activeId, profile, view3d, ready])

  // 3D layers: the profile through the air and the selected site's radio shadow.
  const samples = useMemo(
    () => (profile.result ? getProfileLines(profile.result, profile.heightA, profile.heightB) : null),
    [profile.result, profile.heightA, profile.heightB],
  )
  useEffect(() => {
    const l = layers3d.current
    if (!l || !ready) return
    const { a, b, hover } = profile
    l.profile.set(samples && a && b ? { a: [a.lon, a.lat], b: [b.lon, b.lat], samples, hover } : null)
  }, [samples, profile, view3d, ready])

  useEffect(() => {
    const l = layers3d.current
    if (!l || !ready) return
    l.coverage.set(shadow3d ? shadow : null)
  }, [shadow, shadow3d, view3d, ready])

  // Rotate buttons under the zoom buttons while the 3D view is on.
  const [turnSlot, setTurnSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m || !view3d) return
    const slot = new ControlSlot()
    m.addControl(slot, 'top-right')
    setTurnSlot(slot.el)
    return () => {
      m.removeControl(slot)
      setTurnSlot(null)
    }
  }, [view3d])

  // Desktop: what the node colours mean, above the scale bar. Phones have it in the node list.
  const [legendSlot, setLegendSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m || mobile) return
    const slot = new ControlSlot('maplibregl-ctrl')
    m.addControl(slot, 'bottom-left')
    setLegendSlot(slot.el)
    return () => {
      m.removeControl(slot)
      setLegendSlot(null)
    }
  }, [mobile])

  // Turning the 3D view on/off: terrain and sky, then the camera.
  const shown3d = useRef(view3d)
  useEffect(() => {
    const m = map.current
    if (!m || !ready || shown3d.current === view3d) return
    shown3d.current = view3d
    apply3dLayers(m, view3d, dark)
    if (view3d) {
      m.setMaxPitch(MAX_PITCH_3D)
      m.easeTo({ pitch: PITCH_3D, duration: 1000 })
    } else {
      m.easeTo({ pitch: 0, bearing: 0, duration: 1000 })
      m.once('moveend', () => {
        if (!useCoverage.getState().view3d) m.setMaxPitch(60)
      })
    }
  }, [view3d, ready, dark])

  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    syncRoute(m)
  }, [route, routeSelected, ready])

  // Live traffic: recent packets fade in where they left off, then each new one travels its path.
  useEffect(() => {
    const layer = traffic.current
    if (!layer || !ready) return
    if (!trafficOn) return layer.clear()
    const selfAt = (): [number, number] | null => {
      const s = useMesh.getState().selfInfo
      return s && hasLocation(s.lat, s.lon) ? [s.lon, s.lat] : null
    }
    const log = useMesh.getState().rxLog
    let last = log.length ? log[log.length - 1].id : 0
    const now = Date.now()
    for (const item of log) {
      if (now - item.at >= TRAIL_MS) continue
      const t = traceOf(item)
      if (t) layer.add(t, selfAt(), now - item.at)
    }
    const unsubscribe = useMesh.subscribe((s) => {
      if (s.rxLog.at(-1)?.id === last) return
      const fresh = []
      for (let i = s.rxLog.length - 1; i >= 0 && s.rxLog[i].id > last; i--) fresh.unshift(s.rxLog[i])
      if (!fresh.length) return
      last = fresh[fresh.length - 1].id
      for (const item of fresh) {
        const t = traceOf(item)
        if (t) layer.add(t, selfAt())
      }
    })
    return () => {
      unsubscribe()
      layer.clear()
    }
  }, [trafficOn, ready])

  // Chat on the map: a bubble per sender, at where they were.
  useEffect(() => {
    const layer = chatBubbles.current
    if (!layer || !ready) return
    layer.set(
      chatOn
        ? chat.bubbles.map(({ message: m, place, open, selected }) => ({
            who: m.who!,
            id: m.id,
            lon: place.lon,
            lat: place.lat,
            name: chat.nameOf(m),
            text: bubbleText(m.text),
            time: formatClock(m.at, use24h),
            out: m.out,
            open,
            selected,
          }))
        : [],
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOn, chat.bubbles, ready, use24h, notes, contacts])

  // Frame a conversation's senders when it is first shown.
  const chatFramed = useRef<string | null>(null)
  const chatPlaced = chat.messages.filter((x) => x.place)
  useEffect(() => {
    const m = map.current
    if (!chatOn) chatFramed.current = null
    if (!m || !ready || !chatOn || !chat.convKey || !chatPlaced.length || chatFramed.current === chat.convKey) return
    chatFramed.current = chat.convKey
    const points = chatPlaced.map((x) => [x.place!.lon, x.place!.lat] as [number, number])
    const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]))
    // Room for the bubbles, which stand above their points and are up to 220 px wide. On a desktop, also for the buttons
    // at the top; phones already pad the map for those and for the sheet.
    const padding = mobile ? { top: 80, bottom: 16, left: 40, right: 40 } : { top: 160, bottom: 40, left: 130, right: 130 }
    m.fitBounds(bounds, { padding, maxZoom: 13, duration: reducedMotion() ? 0 : 800, pitch: m.getPitch() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOn, chat.convKey, chatPlaced.length, ready])

  // Bring the message picked in the list or the replay into view. A replay only moves the map when it has to.
  const chatShown = chat.following ? undefined : chat.messages[chat.cursor]
  useEffect(() => {
    const m = map.current
    const place = chatShown?.place
    if (!m || !ready || !place) return
    const at: [number, number] = [place.lon, place.lat]
    if (chatPlaying && m.getBounds().contains(at)) return
    m.easeTo({ center: at, zoom: Math.max(m.getZoom(), 10), duration: reducedMotion() ? 0 : 600 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatShown?.id, ready])

  // Frame a route when it is shown.
  useEffect(() => {
    const m = map.current
    const view = useRoute.getState().view
    if (!m || !ready || !view) return
    const points = view.paths.flatMap((p) => p.stops.map((s) => s.node).filter(isPlaced)).map((n) => [n.lon, n.lat] as [number, number])
    if (!points.length) return
    const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]))
    m.fitBounds(bounds, { padding: { top: 80, bottom: 80, left: 80, right: 80 }, maxZoom: 13, duration: 800, pitch: m.getPitch() })
  }, [routeNonce, ready])

  // Frame new sites and profiles.
  useEffect(() => {
    const m = map.current
    if (!m || !fit) return
    m.fitBounds(fit.bounds, { padding: 60, maxZoom: 13, duration: 800, pitch: m.getPitch() })
  }, [fit])

  // Phones: the buttons cover the top of the map and the tools sheet its bottom. Pad the
  // camera by both so flights and fits centre on the part still visible.
  const sheet = useRef<HTMLElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const m = map.current
    if (!m) return
    let top = 0
    let bottom = 0
    let waiting = false
    const apply = () => {
      const p = m.getPadding()
      if (p.top === top && p.bottom === bottom) return
      if (m.isMoving()) {
        // Let the flight land, then slide its target clear of the sheet.
        if (!waiting) {
          waiting = true
          m.once('moveend', () => {
            waiting = false
            m.easeTo({ padding: { ...m.getPadding(), top, bottom }, duration: 300 })
          })
        }
        return
      }
      // Otherwise keep what is on screen where it is: the new centre is the point already drawn there.
      const { left = 0, right = 0 } = p
      const el = m.getContainer()
      const at = m.unproject([left + (el.clientWidth - left - right) / 2, top + (el.clientHeight - top - bottom) / 2])
      m.jumpTo({ center: at, padding: { ...p, top, bottom } })
    }
    const over = controls.current
    if (!mobile || !over) {
      apply()
      return
    }
    const ro = new ResizeObserver(() => {
      top = over.offsetTop + over.offsetHeight
      bottom = sheet.current?.offsetHeight ?? 0
      apply()
    })
    ro.observe(over)
    if (sheet.current) ro.observe(sheet.current)
    return () => ro.disconnect()
  }, [mobile, docked])

  // Focus a contact opened from elsewhere, unless the map was just opened to show a route.
  useEffect(() => {
    const m = map.current
    const c = focusKey ? contacts[focusKey] : undefined
    const head = focusKey ? tracks[focusKey]?.at(-1) : undefined
    const at: [number, number] | null = head ? [head.lon, head.lat] : c && hasLocation(c.lat, c.lon) ? [c.lon, c.lat] : null
    if (!m || !ready || !c || !at) return
    const r = useRoute.getState()
    if (r.view && Date.now() - r.nonce < 2000) return
    m.flyTo({ center: at, zoom: Math.max(m.getZoom(), 11), duration: 800 })
    showPopup(m, focusKey!, at)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, ready])

  function addLayers(m: maplibregl.Map) {
    const colors = {
      chat: cssVar('--primary') || '#2563eb',
      repeater: cssVar('--success') || '#16a34a',
      room: cssVar('--mention') || '#7c3aed',
      sensor: cssVar('--warning') || '#b45309',
      bg: cssVar('--background') || '#fff',
      fg: cssVar('--foreground') || '#000',
    }
    const glyphs = !!m.getStyle().glyphs
    m.addSource('nodes', { type: 'geojson', data: EMPTY, promoteId: 'key' })
    m.addSource('self', { type: 'geojson', data: EMPTY })
    m.addSource('coverage-lines', { type: 'geojson', data: EMPTY })
    m.addSource('planning', { type: 'geojson', data: EMPTY })
    m.addSource('planning-hover', { type: 'geojson', data: EMPTY })
    m.addSource('route', { type: 'geojson', data: EMPTY })
    // the estimates' edge and a directional antenna's direction (the images go under these)
    m.addLayer({
      id: 'coverage-lines',
      type: 'line',
      source: 'coverage-lines',
      paint: { 'line-color': colors.fg, 'line-width': 1.5, 'line-dasharray': [3, 3], 'line-opacity': ['case', ['get', 'active'], 0.7, 0.35] },
    })
    const routeColor: maplibregl.ExpressionSpecification = [
      'match',
      ['get', 'quality'],
      'strong',
      colors.repeater,
      'fair',
      colors.sensor,
      'weak',
      cssVar('--destructive') || '#dc2626',
      colors.chat,
    ]
    const trafficColor: maplibregl.ExpressionSpecification = [
      'match',
      ['get', 'kind'],
      'message',
      cssVar('--traffic-message') || '#257de0',
      'advert',
      cssVar('--traffic-advert') || '#00b894',
      cssVar('--traffic-other') || '#f47230',
    ]
    // The paths, and apart from them the packets' dots and arrival rings, which change far more often (see traffic.ts).
    m.addSource('traffic', { type: 'geojson', data: EMPTY })
    m.addSource('traffic-dots', { type: 'geojson', data: EMPTY })
    // Solid where a leg is one link; dashed where it passes repeaters that can't be placed.
    for (const dashed of [false, true]) {
      m.addLayer({
        id: dashed ? 'traffic-trails-dashed' : 'traffic-trails',
        type: 'line',
        source: 'traffic',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'dashed'], dashed]],
        layout: { 'line-cap': dashed ? 'butt' : 'round', 'line-join': 'round' },
        paint: {
          'line-color': trafficColor,
          'line-width': 2.5,
          'line-opacity': ['get', 'opacity'],
          ...(dashed && { 'line-dasharray': [2, 2] }),
        },
      })
    }
    const leg: maplibregl.FilterSpecification = ['==', ['get', 'kind'], 'leg']
    m.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route',
      filter: ['all', leg, ['get', 'primary']],
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': colors.bg, 'line-width': 7, 'line-opacity': 0.9 },
    })
    for (const dashed of [false, true]) {
      m.addLayer({
        id: dashed ? 'route-line-dashed' : 'route-line',
        type: 'line',
        source: 'route',
        filter: ['all', leg, ['==', ['get', 'dashed'], dashed]],
        layout: { 'line-cap': dashed ? 'butt' : 'round', 'line-sort-key': ['get', 'sort'] },
        paint: {
          'line-color': routeColor,
          'line-width': ['case', ['get', 'primary'], 4, 2],
          'line-opacity': ['case', ['get', 'primary'], 1, 0.4],
          ...(dashed ? { 'line-dasharray': [1.5, 1.5] } : {}),
        },
      })
    }
    const typeColor: maplibregl.ExpressionSpecification = [
      'match',
      ['get', 'type'],
      AdvType.Repeater,
      colors.repeater,
      AdvType.Room,
      colors.room,
      AdvType.Sensor,
      colors.sensor,
      colors.chat,
    ]
    m.addSource('tracks', { type: 'geojson', data: EMPTY })
    m.addLayer({
      id: 'tracks-casing',
      type: 'line',
      source: 'tracks',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': colors.bg, 'line-width': 6, 'line-opacity': 0.85 },
    })
    m.addLayer({
      id: 'tracks-line',
      type: 'line',
      source: 'tracks',
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': colors.fg, 'line-width': 2.5 },
    })
    m.addLayer({
      id: 'tracks-points',
      type: 'circle',
      source: 'tracks',
      filter: ['==', ['get', 'role'], 'fix'],
      paint: { 'circle-radius': 3.5, 'circle-color': colors.fg, 'circle-stroke-width': 1.5, 'circle-stroke-color': colors.bg },
    })
    const dim: maplibregl.ExpressionSpecification = ['case', ['==', ['get', 'reach'], 0], 0.3, 1]
    m.addLayer({
      id: 'nodes-circle',
      type: 'circle',
      source: 'nodes',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 12, 7],
        'circle-color': ['case', ['get', 'heard'], colors.bg, typeColor],
        'circle-stroke-width': ['case', ['get', 'heard'], 2, 1.5],
        'circle-stroke-color': ['case', ['get', 'heard'], typeColor, colors.bg],
        'circle-opacity': dim,
        'circle-stroke-opacity': dim,
      },
    })
    if (glyphs) {
      m.addLayer({
        id: 'nodes-label',
        type: 'symbol',
        source: 'nodes',
        minzoom: 8,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-offset': [0, 1.1],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: { 'text-color': colors.fg, 'text-halo-color': colors.bg, 'text-halo-width': 1.2, 'text-opacity': dim },
      })
    }
    m.addLayer({
      id: 'self-circle',
      type: 'circle',
      source: 'self',
      paint: { 'circle-radius': 8, 'circle-color': colors.bg, 'circle-stroke-width': 3, 'circle-stroke-color': colors.chat },
    })
    // A tracked node's newest position: its type colour, ringed in the trail's colour.
    m.addLayer({
      id: 'tracks-head',
      type: 'circle',
      source: 'tracks',
      filter: ['==', ['get', 'role'], 'head'],
      paint: { 'circle-radius': 8, 'circle-color': typeColor, 'circle-stroke-width': 3, 'circle-stroke-color': colors.fg },
    })
    if (glyphs) {
      m.addLayer({
        id: 'tracks-label',
        type: 'symbol',
        source: 'tracks',
        filter: ['==', ['get', 'role'], 'head'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 12,
          'text-offset': [0, 1.2],
          'text-anchor': 'top',
          'text-allow-overlap': true,
        },
        paint: { 'text-color': colors.fg, 'text-halo-color': colors.bg, 'text-halo-width': 1.5 },
      })
    }
    m.addLayer({
      id: 'planning-line',
      type: 'line',
      source: 'planning',
      filter: ['==', ['get', 'kind'], 'line'],
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': colors.chat, 'line-width': 2.5 },
    })
    m.addLayer({
      id: 'planning-points',
      type: 'circle',
      source: 'planning',
      filter: ['!=', ['get', 'kind'], 'line'],
      paint: {
        'circle-radius': ['case', ['==', ['get', 'kind'], 'end'], 9, 6],
        'circle-color': ['case', ['==', ['get', 'kind'], 'end'], colors.chat, colors.bg],
        'circle-stroke-width': ['case', ['==', ['get', 'kind'], 'end'], 2, 3],
        'circle-stroke-color': ['case', ['==', ['get', 'kind'], 'end'], colors.bg, colors.chat],
      },
    })
    if (glyphs) {
      m.addLayer({
        id: 'planning-labels',
        type: 'symbol',
        source: 'planning',
        filter: ['==', ['get', 'kind'], 'end'],
        layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true },
        paint: { 'text-color': cssVar('--primary-foreground') || '#fff' },
      })
    }
    m.addLayer({
      id: 'planning-hover',
      type: 'circle',
      source: 'planning-hover',
      paint: { 'circle-radius': 5, 'circle-color': colors.fg, 'circle-stroke-width': 2, 'circle-stroke-color': colors.bg },
    })
    m.addLayer({
      id: 'traffic-rings',
      type: 'circle',
      source: 'traffic-dots',
      filter: ['==', ['get', 'role'], 'ring'],
      paint: {
        'circle-radius': ['get', 'radius'],
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-width': 2,
        'circle-stroke-color': trafficColor,
        'circle-stroke-opacity': ['get', 'opacity'],
      },
    })
    m.addLayer({
      id: 'traffic-pulses',
      type: 'circle',
      source: 'traffic-dots',
      filter: ['==', ['get', 'role'], 'pulse'],
      paint: { 'circle-radius': 5, 'circle-color': trafficColor, 'circle-stroke-width': 2, 'circle-stroke-color': colors.bg },
    })
    m.addLayer({
      id: 'route-stops',
      type: 'circle',
      source: 'route',
      filter: ['==', ['get', 'kind'], 'stop'],
      paint: {
        'circle-radius': ['case', ['get', 'end'], 7, 9],
        'circle-color': colors.bg,
        'circle-stroke-width': 2.5,
        'circle-stroke-color': colors.chat,
      },
    })
    const arrowFill = { strong: colors.repeater, fair: colors.sensor, weak: cssVar('--destructive') || '#dc2626', none: colors.chat }
    for (const [quality, fill] of Object.entries(arrowFill)) {
      const id = `route-arrow-${quality}`
      if (!m.hasImage(id)) m.addImage(id, arrowImage(fill, colors.bg), { pixelRatio: 1.5 })
    }
    m.addLayer({
      id: 'route-arrows',
      type: 'symbol',
      source: 'route',
      filter: ['all', leg, ['get', 'primary'], ['get', 'oneWay']],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 120,
        'icon-image': ['concat', 'route-arrow-', ['get', 'quality']],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    })
    if (glyphs) {
      m.addLayer({
        id: 'route-leg-labels',
        type: 'symbol',
        source: 'route',
        filter: ['all', leg, ['!=', ['get', 'label'], '']],
        layout: {
          'symbol-placement': 'line-center',
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11,
          'text-offset': [0, -1],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': colors.fg, 'text-halo-color': colors.bg, 'text-halo-width': 1.5 },
      })
      m.addLayer({
        id: 'route-stop-numbers',
        type: 'symbol',
        source: 'route',
        filter: ['all', ['==', ['get', 'kind'], 'stop'], ['!', ['get', 'end']]],
        layout: { 'text-field': ['get', 'number'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true },
        paint: { 'text-color': colors.fg },
      })
    }
  }

  function popupShell(title: string, metaText: string, links: Array<[string, () => void]>, extra: string[] = []) {
    // Build with DOM APIs: node names come off the air and must not be parsed as HTML.
    const el = document.createElement('div')
    el.className = 'space-y-1 text-sm'
    const t = document.createElement('div')
    t.className = 'font-semibold'
    t.textContent = title
    const meta = document.createElement('div')
    meta.className = 'text-xs text-muted-foreground'
    meta.textContent = metaText
    el.append(t, meta)
    for (const text of extra) {
      const x = document.createElement('div')
      x.className = 'text-xs whitespace-pre-line'
      x.textContent = text
      el.append(x)
    }
    const actions = document.createElement('div')
    actions.className = 'flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs'
    for (const [label, fn] of links) {
      const b = document.createElement('button')
      b.className = 'text-primary hover:underline'
      b.textContent = label
      b.onclick = () => {
        popup.current?.remove()
        fn()
      }
      actions.appendChild(b)
    }
    el.append(actions)
    return el
  }

  function planningLinks(end: MapEnd): Array<[string, () => void]> {
    const { a, b } = useCoverage.getState().profile
    const links: Array<[string, () => void]> = [['Coverage', () => addSite(end)]]
    if (a && !b && a.key !== end.key) links.push(['Profile to here', () => addProfileEnd(end)])
    else links.push(['Profile from here', () => setProfileStart(end)])
    return links
  }

  function showPopup(m: maplibregl.Map, key: string, at?: [number, number]) {
    const c = useMesh.getState().contacts[key]
    if (!c) return showHeardPopup(m, key)
    popup.current?.remove()
    const heard = useMesh.getState().lastHeard[key] ?? (c.lastAdvert ? c.lastAdvert * 1000 : 0)
    const links: Array<[string, () => void]> = []
    if (c.type === AdvType.Chat || c.type === AdvType.Room) links.push(['Message', () => useUi.getState().openConversation(contactConv(key))])
    links.push(['Details', () => useUi.getState().set({ view: 'contacts', detailKey: key })])
    if (hasStoredRoute(c)) links.push(['Route', () => showRoute(contactRoute(c))])
    const notes = useNotes.getState().notes
    const name = displayName(key, c.name, notes)
    links.push(isTracked(key) ? ['Stop tracking', () => void stopTracking([key], name)] : ['Track', () => startTracking(key)])
    links.push(...planningLinks({ key, lat: c.lat, lon: c.lon, name }))
    const link = linkTo(c.lat, c.lon, c.type, key)
    const { contacts, discovered, deviceInfo } = useMesh.getState()
    const clash = clashesFor(contacts, discovered, (deviceInfo?.pathHashMode ?? 0) + 1).byKey.get(key)
    const note = notes[key]?.note
    const extra = [
      link &&
        `Estimated link from ${link.site.name}: ${barsLabel(link.bars).toLowerCase()}, ${link.margin >= 0 ? '+' : '−'}${Math.abs(link.margin).toFixed(0)} dB`,
      clash && `Shares path prefix ${clash.prefix} with ${otherNames(clash, key, (n) => displayName(n.key, n.name, notes))}.`,
      note && (note.length > 160 ? `${note.slice(0, 160)}…` : note),
    ].filter((x): x is string => !!x)
    const meta = `${AdvTypeName[c.type]}, heard ${relativeTime(heard)}`
    const el = popupShell(name, name !== c.name && c.name ? `${meta}. Advertises as ${c.name}` : meta, links, extra)
    popup.current = new maplibregl.Popup({ offset: 10, closeButton: false, maxWidth: '280px', focusAfterOpen: false })
      .setLngLat(at ?? [c.lon, c.lat])
      .setDOMContent(el)
      .addTo(m)
  }

  /** A node heard advertising that isn't in contacts. */
  function showHeardPopup(m: maplibregl.Map, key: string) {
    const { discovered, lastHeard, status } = useMesh.getState()
    const d = discovered[key]
    if (!d) return
    const c = d.contact
    popup.current?.remove()
    const notes = useNotes.getState().notes
    const name = displayName(key, c.name, notes) || `Node ${key.slice(0, 8)}`
    const links: Array<[string, () => void]> = []
    if (status === 'connected') {
      links.push([
        'Add contact',
        () =>
          void addHeardContact(key).then(
            () => toast.success(`Added ${name}`),
            (e) => toast.error('Could not add contact', { description: errorText(e) }),
          ),
      ])
    }
    links.push(...planningLinks({ key, lat: c.lat, lon: c.lon, name }))
    const meta = `${AdvTypeName[c.type]}, heard ${relativeTime(lastHeard[key] ?? d.at)}`
    const el = popupShell(name, meta, links, ['Heard advertising, not in your contacts.'])
    popup.current = new maplibregl.Popup({ offset: 10, closeButton: false, maxWidth: '280px', focusAfterOpen: false })
      .setLngLat([c.lon, c.lat])
      .setDOMContent(el)
      .addTo(m)
  }

  /** When a tracked node was at one of its earlier positions. */
  function showFixPopup(m: maplibregl.Map, p: TrackPoint, at: [number, number]) {
    const c = useMesh.getState().contacts[p.key]
    const name = displayName(p.key, c?.name ?? '', useNotes.getState().notes) || `Node ${p.key.slice(0, 8)}`
    const time = (ms: number) => formatClock(ms, use24h)
    const day = formatDay(p.at)
    const when = `${day === 'Today' ? '' : `${day}, `}${time(p.at)}${p.until - p.at >= 60_000 ? ` to ${time(p.until)}` : ''}`
    const from = p.source === 'telemetry' ? 'its reply to a position request' : 'its advert'
    popup.current?.remove()
    const el = popupShell(name, `Here ${when}`, [], [`From ${from}. ${formatCoord(at[1], at[0])}`])
    popup.current = new maplibregl.Popup({ offset: 6, closeButton: false, maxWidth: '280px', focusAfterOpen: false }).setLngLat(at).setDOMContent(el).addTo(m)
  }

  /** Frames a tracked node's whole trail. */
  function showTrack(key: string) {
    const m = map.current
    const points = tracks[key]
    if (!m || !points?.length) return
    if (points.length === 1) {
      m.flyTo({ center: [points[0].lon, points[0].lat], zoom: Math.max(m.getZoom(), 14), duration: 800 })
      return
    }
    const bounds = new maplibregl.LngLatBounds()
    for (const p of points) bounds.extend([p.lon, p.lat])
    m.fitBounds(bounds, { padding: 80, maxZoom: 15, duration: 800, pitch: m.getPitch() })
  }

  function showSelfPopup(m: maplibregl.Map) {
    const s = useMesh.getState().selfInfo
    if (!s || !hasLocation(s.lat, s.lon)) return
    popup.current?.remove()
    const el = popupShell(`${s.name} (you)`, formatCoord(s.lat, s.lon), planningLinks({ key: 'self', lat: s.lat, lon: s.lon, name: s.name }))
    popup.current = new maplibregl.Popup({ offset: 10, closeButton: false, maxWidth: '280px', focusAfterOpen: false }).setLngLat([s.lon, s.lat]).setDOMContent(el).addTo(m)
  }

  async function setMyLocation(lat: number, lng: number) {
    setMenu(null)
    try {
      await requireClient().setAdvertLatLon(lat, lng)
      await refreshSelf()
      toast.success('Location saved on the radio', { description: 'It is included in your next advert if location sharing is on.' })
    } catch (e) {
      toast.error('Could not set location', { description: errorText(e) })
    }
  }

  function estimateOwn() {
    if (self && hasLocation(self.lat, self.lon)) addSite({ key: 'self', lat: self.lat, lon: self.lon, name: self.name })
    else toast('No location for this radio', { description: 'Right-click the map and choose “Coverage from here”, or set your location first.' })
  }

  const pick = (fn: (end: MapEnd) => void, name: string) => {
    if (!menu) return
    fn({ key: null, lat: menu.lat, lon: menu.lng, name })
    setMenu(null)
  }
  /** From the node list: fly to the node and show its popup. */
  const pickNode: NodePick = (key) => {
    setListOpen(false)
    const m = map.current
    if (!m) return
    if (key === 'self') {
      if (!self || !hasLocation(self.lat, self.lon)) return
      m.flyTo({ center: [self.lon, self.lat], zoom: Math.max(m.getZoom(), 12), duration: 800 })
      showSelfPopup(m)
    } else if (useUi.getState().detailKey === key) {
      // Already the focused node, so the focus effect won't run again: fly there directly.
      const c = contacts[key]
      const head = tracks[key]?.at(-1)
      const at: [number, number] | null = head ? [head.lon, head.lat] : c && hasLocation(c.lat, c.lon) ? [c.lon, c.lat] : null
      if (!at) return
      m.flyTo({ center: at, zoom: Math.max(m.getZoom(), 11), duration: 800 })
      showPopup(m, key, at)
    } else {
      useUi.getState().set({ detailKey: key })
    }
  }
  const panels = [
    route && (
      <RoutePanel key="route" onFocus={(lat, lon) => map.current?.flyTo({ center: [lon, lat], zoom: Math.max(map.current.getZoom(), 12), duration: 600 })} />
    ),
    chatList && <ChatMapPanel key="chat" data={chat} />,
    trafficList && <TrafficPanel key="traffic" />,
    trackingList && <TrackingPanel key="tracking" onShow={showTrack} />,
    sites.length > 0 && <CoveragePanel key="coverage" />,
    profile.a && <ProfilePanel key="profile" />,
  ].filter(Boolean)

  return (
    <div className="relative flex h-full">
      <h1 className="sr-only">Map</h1>
      {mobile && listOpen && <NodeSheet located={located} onPick={pickNode} onClose={() => setListOpen(false)} />}
      <div className="relative min-w-0 flex-1">
        <div ref={container} className="size-full" />
        {/* Kept clear of the zoom buttons on the right. */}
        <div ref={controls} className="absolute top-3 left-3 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-2">
          <div className="flex flex-wrap gap-2">
            {mobile ? (
              <Button size="sm" variant="outline" className="h-8 bg-card" onClick={() => setListOpen(true)} aria-label="Node list">
                <List className="size-4" />
              </Button>
            ) : (
              <NodeFinder located={located} onPick={pickNode} />
            )}
            <Button size="sm" variant="outline" className="h-8 bg-card" onClick={estimateOwn} title="Estimate the coverage of this radio">
              <Radar className="size-4" />
              Coverage
            </Button>
            <Button
              size="sm"
              variant="outline"
              className={cn('h-8 bg-card', view3d && 'border-primary text-primary')}
              aria-pressed={view3d}
              onClick={() => setView3d(!view3d)}
              title={view3d ? 'Back to the flat map' : '3D terrain. Right-drag or Ctrl+drag to turn and tilt'}
            >
              <Mountain className="size-4" />
              3D
            </Button>
            <Button
              size="sm"
              variant="outline"
              className={cn('h-8 bg-card', trafficOn && 'border-primary text-primary')}
              aria-pressed={trafficOn}
              onClick={() => setTraffic(!trafficOn)}
              title={trafficOn ? 'Stop showing traffic' : 'Show packets as your radio hears them'}
            >
              <Activity className="size-4" />
              Traffic
            </Button>
            <Button
              size="sm"
              variant="outline"
              className={cn('h-8 bg-card', chatOn && 'border-primary text-primary')}
              aria-pressed={chatOn}
              onClick={() => setChatMap(!chatOn)}
              title={chatOn ? 'Stop showing chat on the map' : 'Show messages where their senders were'}
            >
              <MessagesSquare className="size-4" />
              Chat
            </Button>
          </div>
          {chatOn && chatMin && <ChatMapButton title={chat.options.find((o) => o.convKey === chat.convKey)?.title ?? null} />}
          {trafficOn && trafficMin && <TrafficButton />}
          {trackedCount > 0 && trackingMin && <TrackingButton />}
          {offline && <div className="rounded-md border bg-card px-3 py-1.5 text-xs text-muted-foreground">Map tiles unavailable offline. Node positions are still shown.</div>}
        </div>
        {menu && (
          <div
            className="absolute z-10 w-56 overflow-hidden rounded-md border bg-popover text-sm shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
            style={{ left: menu.x, top: menu.y }}
          >
            <div className="border-b px-3 py-1.5 font-mono text-xs text-muted-foreground">{formatCoord(menu.lat, menu.lng)}</div>
            <MenuItem onClick={() => pick(addSite, `Point ${pointNo.current++}`)}>Coverage from here</MenuItem>
            {profile.a && <MenuItem onClick={() => pick(addProfileEnd, 'Picked point')}>{profile.b ? 'Move profile end B here' : 'Profile to here'}</MenuItem>}
            <MenuItem onClick={() => pick(setProfileStart, 'Picked point')}>Profile from here</MenuItem>
            <div className="border-t" />
            <MenuItem disabled={!online} onClick={() => void setMyLocation(menu.lat, menu.lng)}>
              Set my location here
            </MenuItem>
            <MenuItem
              onClick={() => {
                void navigator.clipboard.writeText(formatCoord(menu.lat, menu.lng))
                setMenu(null)
                toast.success('Coordinates copied')
              }}
            >
              Copy coordinates
            </MenuItem>
          </div>
        )}
        {self && hasLocation(self.lat, self.lon) && (
          <Button
            size="icon"
            variant="outline"
            className="absolute right-[10px] bottom-8 size-8 bg-card"
            aria-label="Centre on me"
            onClick={() => map.current?.flyTo({ center: [self.lon, self.lat], zoom: 12, duration: 800 })}
          >
            <Crosshair className="size-4" />
          </Button>
        )}
      </div>
      {turnSlot && map.current && createPortal(<TurnButtons map={map.current} />, turnSlot)}
      {legendSlot && createPortal(<Legend heard={anyHeard} className="rounded-md border bg-card px-2.5 py-1.5 text-xs text-muted-foreground" />, legendSlot)}
      {docked && (
        <aside
          ref={sheet}
          aria-label="Map tools"
          className={cn(
            'shrink-0 overflow-y-auto bg-card',
            // Phones: a sheet over the bottom of the map.
            mobile ? 'absolute inset-x-0 bottom-0 z-20 max-h-[55%] rounded-t-xl border-t shadow-[0_-2px_8px_rgba(0,0,0,0.08)]' : 'w-[360px] border-l',
          )}
        >
          {panels.map((panel, i) => (
            <Fragment key={i}>
              {i > 0 && <div className="border-t" />}
              {panel}
            </Fragment>
          ))}
        </aside>
      )}
    </div>
  )
}

function MenuItem({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button className="block w-full px-3 py-2 text-left hover:bg-accent disabled:opacity-50" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}
