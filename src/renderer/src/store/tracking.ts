import { create } from 'zustand'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { db, type TrackPoint } from '@/lib/db'

const STORAGE_KEY = 'meshcore-tracking'

/** Minutes between position requests to each tracked node. 0 asks never: positions then come from adverts only. */
export const ASK_INTERVALS = [1, 2, 5, 10, 15, 30, 0] as const
const DEFAULT_INTERVAL = 5

export interface NodeStatus {
  /** When the node was last asked for its position. */
  askedAt?: number
  asking?: boolean
  /** Why the last request gave no position. */
  problem?: string
}

interface Saved {
  /** Tracked nodes by public key, with when tracking started. */
  nodes: Record<string, { since: number }>
  intervalMin: number
  /** The tracking list is minimized to a button on the map. */
  min: boolean
}

interface TrackingState extends Saved {
  status: Record<string, NodeStatus>
}

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return {
      nodes: s.nodes && typeof s.nodes === 'object' ? s.nodes : {},
      intervalMin: (ASK_INTERVALS as readonly number[]).includes(s.intervalMin) ? s.intervalMin : DEFAULT_INTERVAL,
      min: s.min === true,
    }
  } catch {
    return { nodes: {}, intervalMin: DEFAULT_INTERVAL, min: false }
  }
}

/** Nodes followed on the map. Tracking runs in the background (lib/tracker.ts) and is remembered between sessions. */
export const useTracking = create<TrackingState>(() => ({ ...load(), status: {} }))

function save(patch: Partial<Saved>) {
  useTracking.setState(patch)
  const { nodes, intervalMin, min } = useTracking.getState()
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes, intervalMin, min }))
  } catch {
    /* storage full or disabled */
  }
}

export function setNodeStatus(key: string, patch: NodeStatus) {
  useTracking.setState((s) => ({ status: { ...s.status, [key]: { ...s.status[key], ...patch } } }))
}

export const isTracked = (key: string) => key in useTracking.getState().nodes
export const useIsTracked = (key: string) => useTracking((s) => key in s.nodes)

export function setAskInterval(intervalMin: number) {
  save({ intervalMin })
}

export function setTrackingMin(min: boolean) {
  save({ min })
}

export function startTracking(key: string) {
  if (isTracked(key)) return
  save({ nodes: { ...useTracking.getState().nodes, [key]: { since: Date.now() } }, min: false })
}

/** Stops tracking and removes the trails, with an Undo that puts both back. `label` names what was stopped. */
export async function stopTracking(keys: string[], label: string) {
  const before = useTracking.getState()
  const kept = keys.filter((k) => k in before.nodes)
  if (!kept.length) return
  const points = await db.trackPoints.where('key').anyOf(kept).toArray()
  const nodes = { ...before.nodes }
  const status = { ...before.status }
  for (const k of kept) {
    delete nodes[k]
    delete status[k]
  }
  useTracking.setState({ status })
  save({ nodes })
  await db.trackPoints.where('key').anyOf(kept).delete()
  toast(`Stopped tracking ${label}`, {
    description: kept.length === 1 ? 'Its trail was removed from the map.' : 'Their trails were removed from the map.',
    action: {
      label: 'Undo',
      onClick: () => {
        void db.trackPoints.bulkPut(points)
        const restored: Saved['nodes'] = {}
        for (const k of kept) restored[k] = before.nodes[k]
        save({ nodes: { ...useTracking.getState().nodes, ...restored } })
      },
    },
  })
}

/** Points of every tracked node, oldest first, by node. */
export function useTracks(): Record<string, TrackPoint[]> {
  const nodes = useTracking((s) => s.nodes)
  const keys = Object.keys(nodes).sort().join(',')
  return (
    useLiveQuery(
      async () => {
        const byKey: Record<string, TrackPoint[]> = {}
        if (!keys) return byKey
        for (const p of await db.trackPoints.where('key').anyOf(keys.split(',')).sortBy('at')) (byKey[p.key] ??= []).push(p)
        return byKey
      },
      [keys],
    ) ?? {}
  )
}
