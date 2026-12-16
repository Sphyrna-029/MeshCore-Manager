import { create } from 'zustand'

const STORAGE_KEY = 'meshcore-sensor-log'

/** Minutes between telemetry requests to a logged node. */
export const LOG_INTERVALS = [5, 10, 15, 30, 60, 120] as const
export const DEFAULT_LOG_MIN = 30

export const intervalLabel = (min: number) => (min < 60 ? `Every ${min} min` : min === 60 ? 'Every hour' : `Every ${min / 60} hours`)

export interface LogStatus {
  /** When the node was last asked for a reading. */
  askedAt?: number
  asking?: boolean
  /** Why the last request gave nothing to graph. */
  problem?: string
}

interface Saved {
  /** Logged nodes by public key: when logging started, and minutes between requests. */
  nodes: Record<string, { since: number; everyMin: number }>
}

interface SensorLogState extends Saved {
  status: Record<string, LogStatus>
}

const validInterval = (m: unknown): m is number => (LOG_INTERVALS as readonly unknown[]).includes(m)

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    const nodes: Saved['nodes'] = {}
    if (s.nodes && typeof s.nodes === 'object') {
      for (const [key, v] of Object.entries(s.nodes as Record<string, { since?: unknown; everyMin?: unknown }>)) {
        nodes[key] = { since: typeof v?.since === 'number' ? v.since : Date.now(), everyMin: validInterval(v?.everyMin) ? v.everyMin : DEFAULT_LOG_MIN }
      }
    }
    return { nodes }
  } catch {
    return { nodes: {} }
  }
}

/** Nodes asked for telemetry on a timer, for graphs. Runs in the background (lib/sensorLogger.ts) and is remembered. */
export const useSensorLog = create<SensorLogState>(() => ({ ...load(), status: {} }))

function save(nodes: Saved['nodes']) {
  useSensorLog.setState({ nodes })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes }))
  } catch {
    /* storage full or disabled */
  }
}

export function setLogStatus(key: string, patch: LogStatus) {
  useSensorLog.setState((s) => ({ status: { ...s.status, [key]: { ...s.status[key], ...patch } } }))
}

export function startLogging(key: string, everyMin: number) {
  save({ ...useSensorLog.getState().nodes, [key]: { since: Date.now(), everyMin } })
}

export function setLogInterval(key: string, everyMin: number) {
  const node = useSensorLog.getState().nodes[key]
  if (node) save({ ...useSensorLog.getState().nodes, [key]: { ...node, everyMin } })
}

/** Stops asking. The readings stay. */
export function stopLogging(key: string) {
  const { [key]: _gone, ...nodes } = useSensorLog.getState().nodes
  const { [key]: _status, ...status } = useSensorLog.getState().status
  useSensorLog.setState({ status })
  save(nodes)
}
