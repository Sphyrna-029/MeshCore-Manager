import { create } from 'zustand'
import {
  DEFAULT_RADIO,
  computeCoverage,
  computeLinkProfile,
  computeOverlap,
  getCoverageBounds,
  getLinkBars,
  releaseCoverage,
  sanitizeSettings,
  validRadio,
  type CoverageResult,
  type CoverageSettings,
  type OverlapResult,
  type ProfileResult,
  type Radio,
} from '@/lib/coverage'
import { AdvType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { hasLocation } from '@/lib/format'
import { useMesh } from '@/store/mesh'

/** A place on the map: a contact (key = public key hex), this radio (key = 'self') or a picked point (key = null). */
export interface MapEnd {
  key: string | null
  lat: number
  lon: number
  name: string
}

export type LinkCounts = Record<1 | 2 | 3, number>

export interface Site extends MapEnd {
  id: number
  settings: CoverageSettings
  result: CoverageResult | null
  linkCounts: LinkCounts | null
  loading: boolean
  error: string
}

export interface ProfileState {
  a: MapEnd | null
  b: MapEnd | null
  heightA: number
  heightB: number
  result: ProfileResult | null
  radio: Radio | null
  loading: boolean
  error: string
  /** sample index hovered in the chart */
  hover: number | null
}

export const MAX_SITES = 6
/** repeaters and room servers usually sit on roofs and masts, above the clutter */
const ELEVATED_TYPES = new Set<number>([AdvType.Repeater, AdvType.Room])
const STORAGE_KEY = 'meshcore-coverage'

interface Stored {
  settings: CoverageSettings
  radioSource: string
  view3d: boolean
  shadow3d: boolean
}

function load(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return {
      settings: sanitizeSettings(s.settings),
      radioSource: typeof s.radioSource === 'string' ? s.radioSource : 'device',
      view3d: s.view3d === true,
      shadow3d: s.shadow3d !== false,
    }
  } catch {
    return { settings: sanitizeSettings(null), radioSource: 'device', view3d: false, shadow3d: true }
  }
}

interface CoverageState {
  sites: Site[]
  activeId: number | null
  /** settings new sites start with (the selected site's, kept for next time) */
  defaults: CoverageSettings
  /** 'device' for the connected radio's settings, else a preset as "freq|bw|sf" */
  radioSource: string
  highlightOverlaps: boolean
  overlap: OverlapResult | null
  profile: ProfileState
  view3d: boolean
  shadow3d: boolean
  /** bumped when the map should frame something */
  fit: { bounds: [[number, number], [number, number]]; seq: number } | null
}

const stored = load()

export const useCoverage = create<CoverageState>()(() => ({
  sites: [],
  activeId: null,
  defaults: stored.settings,
  radioSource: stored.radioSource,
  highlightOverlaps: false,
  overlap: null,
  profile: { a: null, b: null, heightA: 10, heightB: 10, result: null, radio: null, loading: false, error: '', hover: null },
  view3d: stored.view3d,
  shadow3d: stored.shadow3d,
  fit: null,
}))

const get = useCoverage.getState
const set = useCoverage.setState

function persist() {
  const { defaults, radioSource, view3d, shadow3d } = get()
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ settings: defaults, radioSource, view3d, shadow3d }))
  } catch {
    /* storage full or disabled */
  }
}

export const activeSite = (s: CoverageState = get()) => s.sites.find((x) => x.id === s.activeId) ?? null
/** the settings shown in the panel: the selected site's, or the ones new sites start with */
export const currentSettings = (s: CoverageState = get()) => activeSite(s)?.settings ?? s.defaults

/** Radio values for estimates: the connected radio's, or the chosen preset. */
export function currentRadio(source = get().radioSource): Radio {
  if (source === 'device') {
    const self = useMesh.getState().selfInfo
    const radio = self && { freq: self.radioFreq, bw: self.radioBw, sf: self.radioSf }
    if (validRadio(radio)) return radio
    return DEFAULT_RADIO
  }
  const [freq, bw, sf] = source.split('|').map(Number)
  const radio = { freq, bw, sf }
  return validRadio(radio) ? radio : DEFAULT_RADIO
}

let nextSiteId = 1
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const requests = new Map<number, number>()
let fitSeq = 0

function patchSite(id: number, patch: Partial<Site>) {
  set((s) => ({ sites: s.sites.map((x) => (x.id === id ? { ...x, ...patch } : x)) }))
}

function frame(bounds: [[number, number], [number, number]]) {
  set({ fit: { bounds, seq: ++fitSeq } })
}

function schedule(id: number, delay = 250) {
  clearTimeout(timers.get(id))
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id)
      void computeSite(id)
    }, delay),
  )
}

async function computeSite(id: number) {
  const site = get().sites.find((x) => x.id === id)
  if (!site) return
  const request = (requests.get(id) ?? 0) + 1
  requests.set(id, request)
  patchSite(id, { loading: true, error: '' })
  try {
    const result = await computeCoverage(site.lat, site.lon, site.settings, currentRadio())
    const now = get().sites.find((x) => x.id === id)
    if (requests.get(id) !== request || !now) {
      releaseCoverage(result)
      return
    }
    releaseCoverage(now.result)
    patchSite(id, { result, loading: false, error: result.incomplete ? 'Some terrain or land cover tiles failed to load: parts of the estimate may be off.' : '' })
    console.debug('coverage', JSON.stringify(result.stats))
    updateLinkCounts()
    void updateOverlap()
  } catch (e) {
    if (requests.get(id) !== request) return
    patchSite(id, { loading: false, error: (e as Error).message })
  }
}

/** Contacts with a location (and this radio) in reach of each estimate, per number of bars. */
export function updateLinkCounts() {
  const nodes = linkTargets()
  set((s) => ({
    sites: s.sites.map((site) => {
      if (!site.result) return site.linkCounts ? { ...site, linkCounts: null } : site
      const counts: LinkCounts = { 1: 0, 2: 0, 3: 0 }
      for (const node of nodes) {
        if (node.key === site.key) continue
        const margin: number | null = site.result.marginAt(node.lon, node.lat, { clutter: !ELEVATED_TYPES.has(node.type) })
        const bars = margin === null ? 0 : getLinkBars(margin)
        if (bars) counts[bars]++
      }
      return { ...site, linkCounts: counts }
    }),
  }))
}

function linkTargets() {
  const { contacts, selfInfo } = useMesh.getState()
  const nodes = Object.values(contacts)
    .filter((c) => hasLocation(c.lat, c.lon))
    .map((c) => ({ key: toHex(c.publicKey), lat: c.lat, lon: c.lon, type: c.type }))
  if (selfInfo && hasLocation(selfInfo.lat, selfInfo.lon)) nodes.push({ key: 'self', lat: selfInfo.lat, lon: selfInfo.lon, type: AdvType.Chat })
  return nodes
}

/** Best estimated link (bars and margin) from any site to a place; null without estimates covering it. */
export function linkTo(lat: number, lon: number, type: number, key: string | null): { bars: number; margin: number; site: Site } | null {
  let best: { bars: number; margin: number; site: Site } | null = null
  for (const site of get().sites) {
    if (!site.result || (key && site.key === key)) continue
    const margin = site.result.marginAt(lon, lat, { clutter: !ELEVATED_TYPES.has(type) })
    if (margin === null || margin === -Infinity) continue
    if (!best || margin > best.margin) best = { bars: getLinkBars(margin), margin, site }
  }
  return best
}

let overlapRequest = 0
async function updateOverlap() {
  const request = ++overlapRequest
  const { highlightOverlaps, sites } = get()
  const results = sites.map((s) => s.result).filter((r): r is CoverageResult => !!r)
  if (!highlightOverlaps || results.length < 2) {
    releaseCoverage(get().overlap)
    set({ overlap: null })
    return
  }
  const overlap = await computeOverlap(results)
  if (request !== overlapRequest) {
    releaseCoverage(overlap)
    return
  }
  releaseCoverage(get().overlap)
  set({ overlap })
}

// ---------------------------------------------------------------------------
// Actions

/** Adds a coverage site (selected, with the current settings); at MAX_SITES the selected one is replaced. */
export function addSite(end: MapEnd) {
  const existing = end.key ? get().sites.find((s) => s.key === end.key) : undefined
  if (existing) {
    set({ activeId: existing.id })
    return
  }
  const site: Site = { ...end, id: nextSiteId++, settings: { ...currentSettings() }, result: null, linkCounts: null, loading: true, error: '' }
  set((s) => {
    const sites = [...s.sites]
    if (sites.length >= MAX_SITES) {
      const index = Math.max(0, sites.findIndex((x) => x.id === s.activeId))
      releaseCoverage(sites[index].result)
      sites.splice(index, 1, site)
    } else sites.push(site)
    return { sites, activeId: site.id }
  })
  frame(getCoverageBounds(end.lon, end.lat, site.settings.distanceKm))
  schedule(site.id, 0)
}

export function selectSite(id: number) {
  set({ activeId: id })
}

export function removeSite(id = get().activeId) {
  const s = get()
  const index = s.sites.findIndex((x) => x.id === id)
  if (index < 0) return
  releaseCoverage(s.sites[index].result)
  clearTimeout(timers.get(s.sites[index].id))
  requests.delete(s.sites[index].id)
  const sites = s.sites.filter((x) => x.id !== id)
  set({ sites, activeId: s.activeId === id ? (sites[Math.max(0, index - 1)]?.id ?? null) : s.activeId })
  void updateOverlap()
}

export function clearSites() {
  for (const site of get().sites) {
    releaseCoverage(site.result)
    clearTimeout(timers.get(site.id))
  }
  requests.clear()
  set({ sites: [], activeId: null })
  void updateOverlap()
}

/** Changes the selected site's settings (or the defaults without one) and recomputes. */
export function updateSettings(patch: Partial<CoverageSettings>) {
  const s = get()
  const site = activeSite(s)
  const settings = { ...currentSettings(s), ...patch }
  set({ defaults: settings })
  persist()
  if (site) {
    patchSite(site.id, { settings, loading: true })
    if (patch.distanceKm && patch.distanceKm !== site.settings.distanceKm) frame(getCoverageBounds(site.lon, site.lat, patch.distanceKm))
    schedule(site.id)
  }
  // the profile uses the same TX power, gain, clutter and ridge settings
  if (s.profile.a && s.profile.b && !('distanceKm' in patch && Object.keys(patch).length === 1)) scheduleProfile()
}

/** Moves a site (a picked point dragged on the map). */
export function moveSite(id: number, lat: number, lon: number) {
  patchSite(id, { lat, lon, loading: true })
  schedule(id)
}

export function setRadioSource(radioSource: string) {
  set({ radioSource })
  persist()
  recomputeAll()
}

function recomputeAll() {
  for (const site of get().sites) {
    patchSite(site.id, { loading: true })
    schedule(site.id, 0)
  }
  if (get().profile.b) scheduleProfile(0)
}

export function setHighlightOverlaps(on: boolean) {
  set({ highlightOverlaps: on })
  void updateOverlap()
}

export function setView3d(on: boolean) {
  set({ view3d: on })
  persist()
}

export function setShadow3d(on: boolean) {
  set({ shadow3d: on })
  persist()
}

// ---------------------------------------------------------------------------
// Profile

function patchProfile(patch: Partial<ProfileState>) {
  set((s) => ({ profile: { ...s.profile, ...patch } }))
}

let profileTimer: ReturnType<typeof setTimeout> | undefined
let profileRequest = 0

function scheduleProfile(delay = 250) {
  clearTimeout(profileTimer)
  profileTimer = setTimeout(() => void computeProfileNow(), delay)
}

async function computeProfileNow() {
  const request = ++profileRequest
  const { a, b, heightA, heightB } = get().profile
  if (!a || !b) return
  const radio = currentRadio()
  patchProfile({ loading: true, error: '', hover: null })
  try {
    const result = await computeLinkProfile({ lat: a.lat, lon: a.lon, height: heightA }, { lat: b.lat, lon: b.lon, height: heightB }, currentSettings(), radio)
    if (request !== profileRequest) return
    console.debug('profile', JSON.stringify(result.stats))
    patchProfile({ result, radio, loading: false, error: result.incomplete ? 'Some tiles failed to load: parts of the profile may be off.' : '' })
  } catch (e) {
    if (request !== profileRequest) return
    patchProfile({ result: null, loading: false, error: (e as Error).message })
  }
}

const sameSpot = (p: MapEnd | null, q: MapEnd | null) => !!p && !!q && p.key === q.key && p.lat === q.lat && p.lon === q.lon

/** Sets the next free end (A first); with both set, replaces B. */
export function addProfileEnd(end: MapEnd) {
  const { a } = get().profile
  if (!a) patchProfile({ a: end, result: null, error: '' })
  else if (sameSpot(a, end)) return
  else setProfileEnds(a, end)
}

export function setProfileStart(end: MapEnd) {
  const { b } = get().profile
  if (b && !sameSpot(b, end)) setProfileEnds(end, b)
  else patchProfile({ a: end, b: null, result: null, error: '' })
}

function setProfileEnds(a: MapEnd, b: MapEnd) {
  patchProfile({ a, b, result: null, error: '', loading: true })
  frame([
    [Math.min(a.lon, b.lon), Math.min(a.lat, b.lat)],
    [Math.max(a.lon, b.lon), Math.max(a.lat, b.lat)],
  ])
  scheduleProfile(0)
}

export function moveProfileEnd(which: 'a' | 'b', lat: number, lon: number) {
  const end = get().profile[which]
  if (!end) return
  patchProfile({ [which]: { ...end, lat, lon } })
  if (get().profile.b) scheduleProfile()
}

export function swapProfileEnds() {
  const { a, b, heightA, heightB } = get().profile
  patchProfile({ a: b, b: a, heightA: heightB, heightB: heightA })
  if (a && b) scheduleProfile(0)
}

export function setProfileHeights(patch: Partial<Pick<ProfileState, 'heightA' | 'heightB'>>) {
  patchProfile(patch)
  if (get().profile.b) scheduleProfile()
}

export function setProfileHover(hover: number | null) {
  if (get().profile.hover !== hover) patchProfile({ hover })
}

export function closeProfile() {
  ++profileRequest
  clearTimeout(profileTimer)
  patchProfile({ a: null, b: null, result: null, radio: null, loading: false, error: '', hover: null })
}

// The connected radio's settings drive the estimates: recompute when they change.
let lastRadio = JSON.stringify(currentRadio('device'))
useMesh.subscribe((s, prev) => {
  if (s.contacts !== prev.contacts && get().sites.some((x) => x.result)) updateLinkCounts()
  if (s.selfInfo === prev.selfInfo) return
  const radio = JSON.stringify(currentRadio('device'))
  if (radio === lastRadio) return
  lastRadio = radio
  if (get().radioSource === 'device') recomputeAll()
})
