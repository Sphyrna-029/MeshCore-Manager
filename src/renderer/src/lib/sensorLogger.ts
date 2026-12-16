/**
 * Telemetry logging in the background: runs for the whole app, whichever view is open, asking each logged node for a
 * reading when its interval has passed since its last one. A reading taken any other way (asked for by hand, or by
 * node tracking) counts, so a node is never asked twice in quick succession.
 */
import { errorText } from './session'
import { sensorValues } from './sensorSeries'
import { lastReadingAt, requestTelemetry } from './telemetry'
import { useMesh } from '@/store/mesh'
import { setLogStatus, useSensorLog } from '@/store/sensorLog'

/** How often to check whether a node is due. Requests themselves go out one at a time. */
const TICK_MS = 5000

let busy = false

/** When the node is next due a request: its interval after its last reading or request, whichever is later. */
async function nextDueAt(key: string): Promise<number | null> {
  const node = useSensorLog.getState().nodes[key]
  if (!node) return null
  const last = Math.max(useSensorLog.getState().status[key]?.askedAt ?? 0, await lastReadingAt(key))
  return last + node.everyMin * 60_000
}

/** Asks the logged node that has been due longest, if any is and nothing else is being asked. */
async function tick() {
  if (busy || useMesh.getState().status !== 'connected') return
  busy = true
  let key: string | undefined
  try {
    const now = Date.now()
    let earliest = Infinity
    for (const k of Object.keys(useSensorLog.getState().nodes)) {
      if (!useMesh.getState().contacts[k]) continue
      const due = await nextDueAt(k)
      if (due !== null && due <= now && due < earliest) {
        earliest = due
        key = k
      }
    }
    const contact = key && useMesh.getState().contacts[key]
    if (!key || !contact || useMesh.getState().status !== 'connected') return
    setLogStatus(key, { asking: true, askedAt: now })
    const values = await requestTelemetry(contact)
    setLogStatus(key, {
      problem: sensorValues(values).length ? undefined : 'It replied, but with no readings to graph.',
    })
  } catch (e) {
    if (key) setLogStatus(key, { problem: `No reply to the last request (${errorText(e).replace(/\.$/, '')}).` })
  } finally {
    if (key) setLogStatus(key, { asking: false })
    busy = false
  }
}

let stop: (() => void) | null = null

/** Starts background logging. Safe to call more than once. */
export function startSensorLogger() {
  if (stop) return
  const offMesh = useMesh.subscribe((s, prev) => {
    if (s.status === 'connected' && prev.status !== 'connected') void tick()
  })
  const offLog = useSensorLog.subscribe((s, prev) => {
    if (s.nodes !== prev.nodes) void tick()
  })
  const timer = setInterval(() => void tick(), TICK_MS)
  stop = () => {
    offMesh()
    offLog()
    clearInterval(timer)
    stop = null
  }
}

// In development, a reloaded copy of this module must not leave the old timer asking too.
import.meta.hot?.dispose(() => stop?.())
