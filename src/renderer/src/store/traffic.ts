import { create } from 'zustand'

const STORAGE_KEY = 'meshcore-traffic'

interface TrafficState {
  /** The map draws packets as they're heard. */
  on: boolean
  /** The packet list is minimized to a button on the map, giving the map its column back. */
  min: boolean
}

function load(): TrafficState {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return { on: s.on === true, min: s.min === true }
  } catch {
    return { on: false, min: false }
  }
}

/** Whether the map shows live traffic, and whether its list is minimized. Remembered between sessions. */
export const useTraffic = create<TrafficState>(() => load())

function save(patch: Partial<TrafficState>) {
  useTraffic.setState(patch)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(useTraffic.getState()))
  } catch {
    /* storage full or disabled */
  }
}

/** Turning traffic on always shows the list, so you can see what it does. */
export function setTraffic(on: boolean) {
  save(on ? { on, min: false } : { on })
}

export function setTrafficMin(min: boolean) {
  save({ min })
}
