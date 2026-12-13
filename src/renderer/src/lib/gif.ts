import { useSettings } from '@/store/settings'

export interface GifResult {
  id: string
  title: string
  preview: string
  width: number
  height: number
  /** Short URL to send over the mesh. */
  sendUrl: string
}

export class GifError extends Error {}

export async function searchGifs(query: string, signal?: AbortSignal): Promise<GifResult[]> {
  const s = useSettings.getState()
  if (s.gifProvider === 'giphy') return giphy(query, s.giphyKey, s.gifRating, signal)
  if (s.gifProvider === 'tenor') return tenor(query, s.tenorKey, s.gifRating, signal)
  throw new GifError('GIF search is turned off')
}

export function gifSearchReady(): boolean {
  const s = useSettings.getState()
  return (s.gifProvider === 'giphy' && !!s.giphyKey) || (s.gifProvider === 'tenor' && !!s.tenorKey)
}

async function getJson(url: string, signal?: AbortSignal) {
  const res = await fetch(url, { signal, referrerPolicy: 'no-referrer' })
  if (res.status === 401 || res.status === 403) throw new GifError('The GIF service rejected the API key')
  if (!res.ok) throw new GifError(`GIF service error ${res.status}`)
  return res.json()
}

interface GiphyItem {
  id: string
  title: string
  images: { fixed_width_small?: { url: string; width: string; height: string }; fixed_width: { url: string; width: string; height: string } }
}

async function giphy(q: string, key: string, rating: string, signal?: AbortSignal): Promise<GifResult[]> {
  if (!key) throw new GifError('Add a GIPHY API key in Settings')
  const base = q.trim()
    ? `https://api.giphy.com/v1/gifs/search?q=${encodeURIComponent(q.trim())}&`
    : 'https://api.giphy.com/v1/gifs/trending?'
  const json = await getJson(`${base}api_key=${encodeURIComponent(key)}&limit=30&rating=${rating}&bundle=messaging_non_clips`, signal)
  return (json.data as GiphyItem[]).map((g) => {
    const img = g.images.fixed_width_small ?? g.images.fixed_width
    return {
      id: g.id,
      title: g.title,
      preview: img.url,
      width: Number(img.width),
      height: Number(img.height),
      sendUrl: `https://i.giphy.com/${g.id}.webp`,
    }
  })
}

interface TenorItem {
  id: string
  content_description: string
  media_formats: Record<string, { url: string; dims: [number, number] }>
}

async function tenor(q: string, key: string, rating: string, signal?: AbortSignal): Promise<GifResult[]> {
  if (!key) throw new GifError('Add a Tenor API key in Settings')
  const filter = rating === 'g' ? 'high' : rating === 'pg' ? 'medium' : rating === 'pg-13' ? 'low' : 'off'
  const base = q.trim()
    ? `https://tenor.googleapis.com/v2/search?q=${encodeURIComponent(q.trim())}&`
    : 'https://tenor.googleapis.com/v2/featured?'
  const json = await getJson(
    `${base}key=${encodeURIComponent(key)}&client_key=meshcore_desktop&limit=30&media_filter=tinygif,gif&contentfilter=${filter}`,
    signal,
  )
  return (json.results as TenorItem[])
    .filter((t) => t.media_formats.gif)
    .map((t) => {
      const prev = t.media_formats.tinygif ?? t.media_formats.gif
      return {
        id: t.id,
        title: t.content_description,
        preview: prev.url,
        width: prev.dims[0],
        height: prev.dims[1],
        sendUrl: t.media_formats.gif.url,
      }
    })
}
