export interface RadioPreset {
  title: string
  description?: string
  frequency: number
  bandwidth: number
  spreadingFactor: number
  codingRate: number
  pathHashSize?: number
}

const URL = 'https://api.meshcore.nz/api/v1/config'
const CACHE = 'meshcore-presets'

/** Shipped copy of a few documented presets for first run without internet. */
const FALLBACK: RadioPreset[] = [
  { title: 'Australia (Narrow)', frequency: 916.575, bandwidth: 62.5, spreadingFactor: 7, codingRate: 7 },
  { title: 'New Zealand (Narrow)', frequency: 917.375, bandwidth: 62.5, spreadingFactor: 7, codingRate: 5, pathHashSize: 2 },
  { title: 'Portugal 868', frequency: 869.618, bandwidth: 62.5, spreadingFactor: 7, codingRate: 6 },
]

interface ApiEntry {
  title?: string
  description?: string
  frequency?: string
  spreading_factor?: string
  bandwidth?: string
  coding_rate?: string
  network_settings?: { path_hash_size?: number }
}

function parse(entries: ApiEntry[]): RadioPreset[] {
  return entries
    .map((e) => ({
      title: e.title ?? 'Preset',
      description: e.description,
      frequency: Number(e.frequency),
      bandwidth: Number(e.bandwidth),
      spreadingFactor: Number(e.spreading_factor),
      codingRate: Number(e.coding_rate),
      pathHashSize: e.network_settings?.path_hash_size,
    }))
    .filter((p) => p.frequency > 0 && p.bandwidth > 0 && p.spreadingFactor >= 5 && p.codingRate >= 5)
}

export async function loadPresets(): Promise<{ presets: RadioPreset[]; source: 'live' | 'cached' | 'builtin' }> {
  try {
    const res = await fetch(URL, { signal: AbortSignal.timeout(6000) })
    if (!res.ok) throw new Error(String(res.status))
    const json = await res.json()
    const presets = parse(json?.config?.suggested_radio_settings?.entries ?? [])
    if (presets.length) {
      localStorage.setItem(CACHE, JSON.stringify(presets))
      return { presets, source: 'live' }
    }
  } catch {
    /* offline: fall through */
  }
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as RadioPreset[] | null
    if (cached?.length) return { presets: cached, source: 'cached' }
  } catch {
    /* ignore */
  }
  return { presets: FALLBACK, source: 'builtin' }
}

export const BANDWIDTHS = [7.8, 10.4, 15.6, 20.8, 31.25, 41.7, 62.5, 125, 250, 500]
