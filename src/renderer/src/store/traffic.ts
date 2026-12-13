import { create } from 'zustand'

const STORAGE_KEY = 'meshcore-traffic'

function load(): boolean {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}').on === true
  } catch {
    return false
  }
}

/** Whether the map shows live traffic. Remembered between sessions. */
export const useTraffic = create<{ on: boolean }>(() => ({ on: load() }))

export function setTraffic(on: boolean) {
  useTraffic.setState({ on })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ on }))
  } catch {
    /* storage full or disabled */
  }
}
