// Images can't travel over LoRa (160-byte messages), so "embeds" are links that the client
// recognises and renders inline. Any client still sees a plain, working URL.

export interface MediaRef {
  /** URL as written in the message. */
  source: string
  /** URL to load (may be rewritten to a direct media file). */
  src: string
  kind: 'image' | 'video'
  host: string
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/gi
const IMAGE_EXT = /\.(gif|png|jpe?g|webp|avif|bmp)(\?[^#]*)?(#.*)?$/i
const VIDEO_EXT = /\.(mp4|webm|gifv)(\?[^#]*)?(#.*)?$/i

export function findUrls(text: string): Array<{ url: string; index: number }> {
  const out: Array<{ url: string; index: number }> = []
  for (const m of text.matchAll(URL_RE)) out.push({ url: m[0], index: m.index ?? 0 })
  return out
}

export function toMedia(url: string): MediaRef | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.replace(/^www\./, '')
  const path = u.pathname

  // giphy.com/gifs/some-title-<id>  ->  i.giphy.com/<id>.webp
  if (host === 'giphy.com') {
    const m = path.match(/^\/(?:gifs|stickers)\/(?:[\w-]*-)?([A-Za-z0-9]{8,})\/?$/)
    if (m) return { source: url, src: `https://i.giphy.com/${m[1]}.webp`, kind: 'image', host: 'giphy.com' }
    return null
  }
  // imgur .gifv is an mp4
  if (host === 'i.imgur.com' && /\.gifv$/i.test(path)) {
    return { source: url, src: url.replace(/\.gifv$/i, '.mp4'), kind: 'video', host }
  }
  if (IMAGE_EXT.test(path)) return { source: url, src: url, kind: 'image', host }
  if (VIDEO_EXT.test(path)) return { source: url, src: url, kind: 'video', host }
  // Known media CDNs that serve images without an extension in some URLs.
  if (/(^|\.)giphy\.com$/.test(host) && path.startsWith('/media/')) return { source: url, src: url, kind: 'image', host }
  if (host === 'media.tenor.com') return { source: url, src: url, kind: 'image', host }
  return null
}

export function extractMedia(text: string): MediaRef[] {
  const seen = new Set<string>()
  const out: MediaRef[] = []
  for (const { url } of findUrls(text)) {
    const m = toMedia(url)
    if (m && !seen.has(m.src)) {
      seen.add(m.src)
      out.push(m)
    }
  }
  return out
}

/** True when the message is nothing but one media link (the URL text can then be hidden). */
export function isMediaOnly(text: string): boolean {
  const t = text.trim()
  const urls = findUrls(t)
  return urls.length === 1 && urls[0].url === t && toMedia(t) !== null
}
