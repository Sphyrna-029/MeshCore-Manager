/**
 * Node tracking in the background: runs for the whole app, whichever view is open, until tracking is turned off.
 * Positions come from two places: every advert a tracked node sends, and a telemetry request on a timer, which works
 * when the node has GPS and shares its location with you.
 */
import Dexie from 'dexie'
import { db } from './db'
import { hasLocation } from './format'
import { decodeLpp } from './meshcore/lpp'
import { errorText, requireClient } from './session'
import { gpsFromLpp, mergeFix, type Fix } from './tracks'
import { useMesh } from '@/store/mesh'
import { isTracked, setNodeStatus, useTracking } from '@/store/tracking'

/** How often to check whether a node is due a position request. Requests themselves go out one at a time. */
const TICK_MS = 5000

const writes = new Map<string, Promise<void>>()
const seenAdvert: Record<string, number> = {}
let asking = false

/** Adds a fix to a node's track. Writes for one node run in order, so two fixes never both start a new point. */
function recordFix(key: string, fix: Fix): Promise<void> {
  const next = (writes.get(key) ?? Promise.resolve())
    .then(async () => {
      if (!isTracked(key)) return
      const last = await db.trackPoints.where('[key+at]').between([key, Dexie.minKey], [key, Dexie.maxKey]).last()
      const change = mergeFix(key, last, fix)
      if (change.kind === 'add') await db.trackPoints.add(change.point)
      else if (change.kind === 'extend') await db.trackPoints.update(change.id, { until: change.until })
    })
    .catch((e) => console.warn('Could not save a track point', e))
  writes.set(key, next)
  return next
}

/** Records the advertised position of tracked nodes whose advert is new. */
function checkAdverts() {
  const { contacts } = useMesh.getState()
  for (const key of Object.keys(useTracking.getState().nodes)) {
    const c = contacts[key]
    if (!c || !c.lastAdvert || !hasLocation(c.lat, c.lon) || seenAdvert[key] === c.lastAdvert) continue
    seenAdvert[key] = c.lastAdvert
    // The advert's own time says when it was there. A clock running fast counts as now.
    void recordFix(key, { lat: c.lat, lon: c.lon, at: Math.min(Date.now(), c.lastAdvert * 1000), source: 'advert' })
  }
}

/** Asks the tracked node that has waited longest, if one is due and nothing else is being asked. */
async function tick() {
  const { nodes, intervalMin, status } = useTracking.getState()
  const mesh = useMesh.getState()
  if (asking || !intervalMin || mesh.status !== 'connected') return
  const now = Date.now()
  const key = Object.keys(nodes)
    .filter((k) => mesh.contacts[k] && now - (status[k]?.askedAt ?? 0) >= intervalMin * 60_000)
    .sort((a, b) => (status[a]?.askedAt ?? 0) - (status[b]?.askedAt ?? 0))[0]
  if (!key) return
  asking = true
  setNodeStatus(key, { asking: true, askedAt: now })
  try {
    const position = gpsFromLpp(decodeLpp(await requireClient().getTelemetry(mesh.contacts[key].publicKey)))
    if (position) {
      await recordFix(key, { ...position, at: Date.now(), source: 'telemetry' })
      setNodeStatus(key, { problem: undefined })
    } else {
      setNodeStatus(key, { problem: 'It replied without a position: no GPS fix yet, or it doesn’t share its location with you.' })
    }
  } catch (e) {
    setNodeStatus(key, { problem: `No reply to the last request (${errorText(e).replace(/\.$/, '')}).` })
  } finally {
    setNodeStatus(key, { asking: false })
    asking = false
  }
}

let stop: (() => void) | null = null

/** Starts background tracking. Safe to call more than once. */
export function startTracker() {
  if (stop) return
  const offMesh = useMesh.subscribe((s, prev) => {
    if (s.contacts !== prev.contacts) checkAdverts()
    if (s.status === 'connected' && prev.status !== 'connected') void tick()
  })
  const offTracking = useTracking.subscribe((s, prev) => {
    if (s.nodes === prev.nodes) return
    checkAdverts()
    void tick()
  })
  const timer = setInterval(() => void tick(), TICK_MS)
  checkAdverts()
  stop = () => {
    offMesh()
    offTracking()
    clearInterval(timer)
    stop = null
  }
}

// In development, a reloaded copy of this module must not leave the old timer asking too.
import.meta.hot?.dispose(() => stop?.())
