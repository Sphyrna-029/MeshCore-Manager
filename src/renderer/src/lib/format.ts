export function formatClock(ms: number, use24h: boolean): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !use24h })
}

export function formatDay(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const yesterday = new Date(today.getTime() - 86_400_000)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

export function relativeTime(ms: number): string {
  if (!ms) return 'never'
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 0) return 'just now'
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  if (s < 86_400 * 30) return `${Math.round(s / 86_400)} d ago`
  return new Date(ms).toLocaleDateString()
}

export function formatDuration(secs: number): string {
  const d = Math.floor(secs / 86_400)
  const h = Math.floor((secs % 86_400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (d) return `${d}d ${h}h`
  if (h) return `${h}h ${m}m`
  return `${m}m ${Math.floor(secs % 60)}s`
}

/** Rough single-cell LiPo state of charge from millivolts. */
export function batteryPercent(mv: number): number {
  const curve: Array<[number, number]> = [
    [4200, 100], [4100, 90], [4000, 80], [3900, 66], [3800, 50], [3750, 40],
    [3700, 30], [3650, 20], [3600, 12], [3500, 5], [3300, 0],
  ]
  if (mv >= curve[0][0]) return 100
  for (let i = 1; i < curve.length; i++) {
    const [v1, p1] = curve[i - 1]
    const [v2, p2] = curve[i]
    if (mv >= v2) return Math.round(p2 + ((mv - v2) / (v1 - v2)) * (p1 - p2))
  }
  return 0
}

export const shortKey = (hex: string, n = 8) => hex.slice(0, n).toUpperCase()

export function formatCoord(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`
}

export const hasLocation = (lat: number, lon: number) => !(lat === 0 && lon === 0)
