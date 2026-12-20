/**
 * Web pages served by room servers (the `room-web-pages` room server firmware).
 *
 * A client asks with an ordinary room message, `GET /path`. The room answers with the page in chunks, each a plain
 * message that starts with a header line `~<chunk>/<total> <path>`. Chunk i carries the sender timestamp base + i - 1,
 * so the chunks of one answer share `senderTimestamp - (chunk - 1)`. A body is gemtext-style lines (`# heading`,
 * `* bullet`, `=> link label`, ``` preformatted ```), or a small HTML page when it starts with `<`.
 * Rooms send pages only to radios that hear them directly (zero hops).
 *
 * Nothing here produces markup: pages become a tree of allowed tags and text, which the view renders as elements.
 */

const REQUEST_RE = /^GET (\/\S{0,63})$/
const CHUNK_RE = /^~(\d{1,2})\/(\d{1,2}) (\/\S{0,63})\n/
const MAX_CHUNKS = 16

export const pageRequest = (path: string) => `GET ${path}`

/** The path of a `GET /path` request, or null for any other text. */
export function requestedPath(text: string): string | null {
  return REQUEST_RE.exec(text)?.[1] ?? null
}

export interface PageChunk {
  /** 1-based. */
  index: number
  total: number
  path: string
  body: string
}

export function parseChunk(text: string): PageChunk | null {
  const m = CHUNK_RE.exec(text)
  if (!m) return null
  const index = Number(m[1])
  const total = Number(m[2])
  if (index < 1 || index > total || total > MAX_CHUNKS) return null
  return { index, total, path: m[3], body: text.slice(m[0].length) }
}

/** A room message that belongs to the page view rather than the chat: a page chunk in, or a page request out. */
export function isPageTraffic(m: { direction: 'in' | 'out'; text: string }): boolean {
  return m.direction === 'in' ? parseChunk(m.text) !== null : requestedPath(m.text) !== null
}

export interface MessageLike {
  direction: 'in' | 'out'
  text: string
  senderTimestamp: number
  receivedAt: number
  status?: string
}

export interface ServedPage {
  path: string
  total: number
  /** Chunk bodies by position; undefined until that chunk arrives. */
  bodies: (string | undefined)[]
  received: number
  complete: boolean
  /** When the first and the latest of its chunks arrived here (ms). */
  firstAt: number
  lastAt: number
  /** The bodies that have arrived, in order. */
  source: string
  /** Bytes of body text that arrived. */
  bytes: number
}

/** The answers in a room's messages, oldest first. Duplicate chunks (resends) count once. */
export function collectPages(messages: MessageLike[]): ServedPage[] {
  const groups = new Map<string, ServedPage>()
  for (const m of messages) {
    if (m.direction !== 'in') continue
    const c = parseChunk(m.text)
    if (!c) continue
    const key = `${c.path}|${c.total}|${m.senderTimestamp - (c.index - 1)}`
    let page = groups.get(key)
    if (!page) {
      page = { path: c.path, total: c.total, bodies: Array(c.total).fill(undefined), received: 0, complete: false, firstAt: m.receivedAt, lastAt: m.receivedAt, source: '', bytes: 0 }
      groups.set(key, page)
    }
    if (page.bodies[c.index - 1] === undefined) {
      page.bodies[c.index - 1] = c.body
      page.received++
    }
    page.firstAt = Math.min(page.firstAt, m.receivedAt)
    page.lastAt = Math.max(page.lastAt, m.receivedAt)
  }
  const enc = new TextEncoder()
  const pages = [...groups.values()]
  for (const p of pages) {
    p.complete = p.received === p.total
    const got = p.bodies.filter((b): b is string => b !== undefined)
    p.source = got.join('\n')
    p.bytes = got.reduce((n, b) => n + enc.encode(b).length, 0)
  }
  return pages.sort((a, b) => a.firstAt - b.firstAt)
}

export interface PageRequest {
  path: string
  at: number
  status?: string
}

/** Page requests sent to a room, oldest first. */
export function collectRequests(messages: MessageLike[]): PageRequest[] {
  const out: PageRequest[] = []
  for (const m of messages) {
    if (m.direction !== 'out') continue
    const path = requestedPath(m.text)
    if (path) out.push({ path, at: m.receivedAt, status: m.status })
  }
  return out.sort((a, b) => a.at - b.at)
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export type LinkTarget = { kind: 'page'; path: string } | { kind: 'web'; url: string }

/** Where a link goes: another page of the same room, or a web address. Anything else is not a link. */
export function linkTarget(href: string): LinkTarget | null {
  const h = href.trim()
  if (/^\/[\x21-\x7e]{0,63}$/.test(h)) return { kind: 'page', path: h }
  if (/^https?:\/\/[^\s<>"'`]+$/i.test(h)) return { kind: 'web', url: h }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s<>"'`]*)?$/i.test(h)) return { kind: 'web', url: `https://${h}` }
  return null
}

// ---------------------------------------------------------------------------
// Page tree
// ---------------------------------------------------------------------------

export type PageTag =
  | 'h1' | 'h2' | 'h3' | 'h4' | 'p' | 'br' | 'hr' | 'ul' | 'ol' | 'li' | 'pre' | 'code' | 'blockquote'
  | 'b' | 'strong' | 'i' | 'em' | 'u' | 's' | 'small' | 'sub' | 'sup' | 'span' | 'div' | 'a'
  | 'table' | 'thead' | 'tbody' | 'tr' | 'th' | 'td'

export interface PageElement {
  tag: PageTag
  /** Links only, and only when linkTarget accepts it. */
  href?: string
  children: PageNode[]
}
export type PageNode = string | PageElement

/** A page's source as a tree: HTML when it starts with '<', gemtext otherwise. */
export function parsePage(source: string): PageNode[] {
  return source.trimStart().startsWith('<') ? parseHtml(source) : parseGemtext(source)
}

export function parseGemtext(source: string): PageNode[] {
  const out: PageNode[] = []
  let list: PageElement | null = null
  let pre: string[] | null = null
  for (const line of source.split('\n')) {
    if (line.startsWith('```')) {
      if (pre) {
        out.push({ tag: 'pre', children: [pre.join('\n')] })
        pre = null
      } else {
        list = null
        pre = []
      }
      continue
    }
    if (pre) {
      pre.push(line)
      continue
    }
    if (line.startsWith('* ')) {
      if (!list) out.push((list = { tag: 'ul', children: [] }))
      list.children.push({ tag: 'li', children: [line.slice(2)] })
      continue
    }
    list = null
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) out.push({ tag: (['h1', 'h2', 'h3'] as const)[heading[1].length - 1], children: [heading[2]] })
    else if (line.startsWith('=>')) {
      const m = /^=>\s*(\S+)\s*(.*)$/.exec(line)
      if (m) out.push(linkNode(m[1], m[2] || m[1]))
    } else if (line.startsWith('>')) out.push({ tag: 'blockquote', children: [line.replace(/^>\s?/, '')] })
    else if (line.trim()) out.push({ tag: 'p', children: [line] })
  }
  if (pre) out.push({ tag: 'pre', children: [pre.join('\n')] }) // a page cut short inside a block
  return out
}

function linkNode(href: string, label: string): PageElement {
  return linkTarget(href) ? { tag: 'a', href: href.trim(), children: [label] } : { tag: 'span', children: [label] }
}

const ALLOWED = new Set<string>([
  'h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'pre', 'code', 'blockquote', 'b', 'strong', 'i', 'em',
  'u', 's', 'small', 'sub', 'sup', 'span', 'div', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
])
/** Structural tags shown as a plain block. */
const AS_DIV = new Set(['section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'center', 'body', 'html', 'figure', 'figcaption'])
/** Dropped with everything inside them. */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'head', 'title', 'svg', 'math', 'textarea', 'select', 'canvas', 'audio', 'video'])
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr', 'source', 'area', 'base', 'col', 'param', 'track', 'embed'])
const MAX_DEPTH = 24
const CONTAINERS = new Set<string>(['ul', 'ol', 'table', 'thead', 'tbody', 'tr'])

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', deg: '°', middot: '·', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←' }

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '�'
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

/** A small, forgiving HTML reader: allowed tags keep their structure, unknown ones keep only their text. */
export function parseHtml(source: string): PageNode[] {
  const root: PageElement = { tag: 'div', children: [] }
  // The open elements, innermost last. A null entry is an unknown tag whose children go to its parent.
  const stack: Array<{ name: string; el: PageElement | null }> = [{ name: '#root', el: root }]
  const parent = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].el) return stack[i].el!
    return root
  }
  const close = (name: string) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].name === name) {
        stack.length = i
        return
      }
    }
  }
  const addText = (t: string) => {
    if (!t) return
    const into = parent()
    // Whitespace between blocks, list items or table rows is layout, not text.
    if (!t.trim() && (into === root || CONTAINERS.has(into.tag))) return
    const kids = into.children
    const last = kids[kids.length - 1]
    if (typeof last === 'string') kids[kids.length - 1] = last + t
    else kids.push(t)
  }

  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/y
  let i = 0
  while (i < source.length) {
    const lt = source.indexOf('<', i)
    if (lt < 0) {
      addText(decodeEntities(source.slice(i)))
      break
    }
    if (lt > i) addText(decodeEntities(source.slice(i, lt)))
    i = lt
    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4)
      i = end < 0 ? source.length : end + 3
      continue
    }
    if (source.startsWith('<!', i) || source.startsWith('<?', i)) {
      const end = source.indexOf('>', i)
      i = end < 0 ? source.length : end + 1
      continue
    }
    tagRe.lastIndex = i
    const m = tagRe.exec(source)
    if (!m) {
      addText('<')
      i++
      continue
    }
    i = tagRe.lastIndex
    const closing = m[1] === '/'
    const name = m[2].toLowerCase()
    const attrs = m[3]
    if (closing) {
      close(name)
      continue
    }
    if (DROP.has(name)) {
      if (!/\/\s*$/.test(attrs) && !VOID.has(name)) {
        const end = source.toLowerCase().indexOf(`</${name}`, i)
        const gt = end < 0 ? -1 : source.indexOf('>', end)
        i = gt < 0 ? source.length : gt + 1
      }
      continue
    }
    // Implied ends, as browsers do: a new item or paragraph closes the open one.
    const top = stack[stack.length - 1].name
    if ((name === 'li' && top === 'li') || (name === 'p' && top === 'p') || ((name === 'td' || name === 'th') && (top === 'td' || top === 'th'))) stack.pop()

    const tag = ALLOWED.has(name) ? (name as PageTag) : AS_DIV.has(name) ? 'div' : null
    if (VOID.has(name)) {
      if (tag === 'br' || tag === 'hr') parent().children.push({ tag, children: [] })
      continue
    }
    if (!tag || stack.length > MAX_DEPTH) {
      stack.push({ name, el: null })
      continue
    }
    const el: PageElement = { tag, children: [] }
    if (tag === 'a') {
      const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs)
      const value = href ? decodeEntities(href[1] ?? href[2] ?? href[3] ?? '') : ''
      if (linkTarget(value)) el.href = value.trim()
      else el.tag = 'span'
    }
    parent().children.push(el)
    stack.push({ name, el })
  }
  return root.children
}
