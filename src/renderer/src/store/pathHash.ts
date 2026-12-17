import { create } from 'zustand'

/**
 * The path hash size each node sends with, as seen on the air. A node puts its own setting in the path of every packet
 * it floods (adverts, and messages without a stored route), so a flooded packet from it says which mode it runs.
 * Zero-hop adverts don't: their path is left empty.
 */

const STORAGE_KEY = 'meshcore-path-hash'
/** Nodes remembered at most: the ones seen longest ago are forgotten first. */
const MAX_NODES = 2000
/** The same size seen again this soon isn't recorded again, which keeps writes down on a busy mesh. */
const REFRESH_MS = 5 * 60_000

export interface PathHashSeen {
  /** Bytes per hop: 1, 2 or 3. */
  size: number
  /** When it was seen, or 0 when the radio's clock gave no usable time. */
  at: number
  /** What showed it: an advert the node flooded, or a message it flooded. */
  from: 'advert' | 'message'
}

const validSize = (n: unknown): n is number => n === 1 || n === 2 || n === 3

function load(): Record<string, PathHashSeen> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, Partial<PathHashSeen>>
    const out: Record<string, PathHashSeen> = {}
    for (const [key, v] of Object.entries(raw)) {
      if (!validSize(v?.size)) continue
      out[key] = { size: v.size, at: typeof v.at === 'number' ? v.at : 0, from: v.from === 'message' ? 'message' : 'advert' }
    }
    return out
  } catch {
    return {}
  }
}

export const usePathHash = create<{ nodes: Record<string, PathHashSeen> }>(() => ({ nodes: load() }))

let saveTimer: ReturnType<typeof setTimeout> | undefined
function saveSoon() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(usePathHash.getState().nodes))
    } catch {
      // Storage full or unavailable: it is only a cache of what was heard.
    }
  }, 2000)
}

/** Remembers the path hash size a node was seen flooding with. An older sighting never replaces a newer one. */
export function notePathHash(key: string, size: number, from: PathHashSeen['from'], at = Date.now()) {
  if (!validSize(size)) return
  const nodes = usePathHash.getState().nodes
  const prev = nodes[key]
  if (prev && prev.at >= at) return
  if (prev && prev.size === size && prev.from === from && at - prev.at < REFRESH_MS) return
  const next = { ...nodes, [key]: { size, at, from } }
  const keys = Object.keys(next)
  if (keys.length > MAX_NODES) {
    keys.sort((a, b) => next[a].at - next[b].at)
    for (const k of keys.slice(0, keys.length - MAX_NODES)) delete next[k]
  }
  usePathHash.setState({ nodes: next })
  saveSoon()
}
