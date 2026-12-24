/**
 * Web pages served by room servers (the `room-web-pages` room server firmware).
 *
 * A client asks with an ordinary room message, `GET /path`. The room answers with the page in chunks, each a plain
 * message that starts with a header line `~<chunk>/<total> <path>`. Chunk i carries the sender timestamp base + i - 1,
 * so the chunks of one answer share `senderTimestamp - (chunk - 1)`. A body is gemtext-style lines (`# heading`,
 * `* bullet`, `=> link label`, ``` preformatted ```), or a small HTML page when it starts with `<`. Either may carry
 * one `%theme` line for its colours and font (see pageTheme).
 * Rooms send pages only to radios that hear them directly (zero hops).
 *
 * A client that has a page can send its tag, `GET /path <tag>` (see pageTag). If the room's page is still the same, it
 * answers with one message, `~= <path> <tag>`, instead of the page. Rooms that predate this send the page anyway.
 *
 * Under `/b` is the room's forum, pages it makes when asked (see the Forum section below). Clients post to it with
 * `POST /b <title>\n<text>` and `POST /b/<id> <text>`, and the room answers `~+ <path>` or `~! <path> <why>`.
 *
 * Nothing here produces markup: pages become a tree of allowed tags and text, which the view renders as elements.
 */

import { toHex, utf8 } from './meshcore/bytes'
import { sha256 } from './meshcore/crypto'

const REQUEST_RE = /^GET (\/\S{0,63})(?: ([0-9a-f]{8}))?$/
const UNCHANGED_RE = /^~= (\/\S{0,63}) ([0-9a-f]{8})$/
const CHUNK_RE = /^~(\d{1,2})\/(\d{1,2}) (\/\S{0,63})\n/
const MAX_CHUNKS = 16

/** A page's tag: the first 4 bytes of the SHA-256 of its text, in hex. The room computes the same from its chunks. */
export const pageTag = (source: string) => toHex(sha256(utf8(source)).subarray(0, 4))

/** Asks for a page; with the tag of the copy we have, the room answers "unchanged" when it still serves that copy. */
export const pageRequest = (path: string, tag?: string) => (tag ? `GET ${path} ${tag}` : `GET ${path}`)

/** The path of a `GET /path` request, or null for any other text. */
export function requestedPath(text: string): string | null {
  return REQUEST_RE.exec(text)?.[1] ?? null
}

/** A room's `~= <path> <tag>`: the page at path is still the copy with that tag. */
export function parseUnchanged(text: string): { path: string; tag: string } | null {
  const m = UNCHANGED_RE.exec(text)
  return m ? { path: m[1], tag: m[2] } : null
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

/** A room message that belongs to the page view rather than the chat: a page chunk or forum answer in, or a page
 * request or forum post out. */
export function isPageTraffic(m: { direction: 'in' | 'out'; text: string }): boolean {
  return m.direction === 'in'
    ? parseChunk(m.text) !== null || parseUnchanged(m.text) !== null || parsePostReply(m.text) !== null
    : requestedPath(m.text) !== null || postedPath(m.text) !== null || deletedPath(m.text) !== null
}

// ---------------------------------------------------------------------------
// Forum
// ---------------------------------------------------------------------------

/** Where a room's forum is: its topics. */
export const FORUM_PATH = '/b'
/** The longest topic title and post, in bytes, as the room keeps them. */
export const FORUM_TITLE_MAX = 40
export const FORUM_TEXT_MAX = 120

export type ForumPlace = { kind: 'topics'; page: number } | { kind: 'topic'; id: number; page: number }

/** What a path of a room's forum shows: a page of its topics, or a page of one topic. Null outside the forum. */
export function forumPlace(path: string): ForumPlace | null {
  const m = /^\/b(?:\/p(\d{1,2})|\/(\d{1,4})(?:\/(\d{1,2}))?)?$/.exec(path)
  if (!m) return null
  if (m[2]) return { kind: 'topic', id: Number(m[2]), page: Number(m[3] ?? 1) }
  return { kind: 'topics', page: Number(m[1] ?? 1) }
}

/**
 * The page before this one in the forum: earlier posts of a topic, or newer topics. The room links only forward, to
 * save bytes, so the app links back itself. Null on a first page.
 */
export function forumPrevious(place: ForumPlace): { path: string; label: string } | null {
  if (place.page < 2) return null
  if (place.kind === 'topic') {
    return { path: `${FORUM_PATH}/${place.id}${place.page > 2 ? `/${place.page - 1}` : ''}`, label: 'Earlier posts' }
  }
  return { path: place.page > 2 ? `${FORUM_PATH}/p${place.page - 1}` : FORUM_PATH, label: 'Newer topics' }
}

/** A path of a room's forum, or under it (where the room answers that the page is gone). */
export const isForumPath = (path: string) => path === FORUM_PATH || path.startsWith(`${FORUM_PATH}/`)

/** A reply to a topic, on one line. */
export const replyRequest = (topic: number, text: string) => `POST ${FORUM_PATH}/${topic} ${oneLine(text)}`
/** A new topic. Its text may be empty. */
export const topicRequest = (title: string, text: string) => `POST ${FORUM_PATH} ${oneLine(title)}\n${oneLine(text)}`
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The longest text a new topic with this title can have: its request has to fit in one message (160 bytes). */
export const topicTextMax = (title: string) => Math.max(0, Math.min(FORUM_TEXT_MAX, 160 - textBytes(`POST ${FORUM_PATH} ${oneLine(title)}\n`)))

const POST_RE = /^POST (\/\S{0,63}) /
/** The path a forum post was sent to, or null for any other text. */
export function postedPath(text: string): string | null {
  const path = POST_RE.exec(text)?.[1] ?? null
  return path === '/m' ? null : path // mail, which the mail view shows
}

/** Deletes a post of a topic, by its time: the room lets its author or the room's admin. */
export const deleteRequest = (topic: number, time: number) => `DEL ${FORUM_PATH}/${topic} ${(time >>> 0).toString(16).padStart(8, '0')}`
const DEL_RE = /^DEL (\/\S{0,63}) [0-9a-f]{1,8}$/
/** The topic a post was deleted from, or null for any other text. */
export function deletedPath(text: string): string | null {
  return DEL_RE.exec(text)?.[1] ?? null
}

/** The room's answer to a forum post or deletion: the page the post is on, the page to show after a deletion (the
 * topics when the topic went with it), or why the room didn't do it. */
export type PostReply = { kind: 'posted'; path: string } | { kind: 'deleted'; path: string } | { kind: 'refused'; path: string; why: string }

export function parsePostReply(text: string): PostReply | null {
  const done = /^~([+-]) (\/\S{0,63})$/.exec(text)
  if (done) return { kind: done[1] === '+' ? 'posted' : 'deleted', path: done[2] }
  const no = /^~! (\/\S{0,63}) (.+)$/s.exec(text)
  // "~! /m": mail to a room with no mailbox, which the mail view shows.
  return no && no[1] !== '/m' ? { kind: 'refused', path: no[1], why: no[2] } : null
}

/**
 * A topic's title, from pages saved here: its first page, or a page of the topics. The room puts it only on a topic's
 * first page, to save bytes. Null when no saved page has it.
 */
export function forumTitle(pages: { path: string; bodies: (string | undefined)[] }[], id: number): string | null {
  const own = new RegExp(`^# (.+)$`, 'm')
  const listed = new RegExp(`^#${id} \\d+ [0-9a-f]{8} (.+)$`, 'm')
  for (let i = pages.length - 1; i >= 0; i--) {
    const { path, bodies } = pages[i]
    const text = bodies.filter((b) => b !== undefined).join('\n')
    if (path === `${FORUM_PATH}/${id}`) {
      const m = own.exec(text.split('\n')[0] ?? '')
      if (m && bodies[0] !== undefined) return m[1]
    } else if (path === FORUM_PATH || /^\/b\/p\d+$/.test(path)) {
      const m = listed.exec(text)
      if (m) return m[1]
    }
  }
  return null
}

/** A topic's posts and when its latest came, from a page of the topics saved here. Null when none lists it. */
export function forumTopicInfo(pages: { path: string; bodies: (string | undefined)[] }[], id: number): { posts: number; time: number } | null {
  const listed = new RegExp(`^#${id} (\\d+) ([0-9a-f]{8}) `, 'm')
  for (let i = pages.length - 1; i >= 0; i--) {
    const { path, bodies } = pages[i]
    if (path !== FORUM_PATH && !/^\/b\/p\d+$/.test(path)) continue
    const m = listed.exec(bodies.filter((b) => b !== undefined).join('\n'))
    if (m) return { posts: Number(m[1]), time: parseInt(m[2], 16) }
  }
  return null
}

/** Who started a topic (the start of their key), from its first page saved here, or null. */
export function forumStarter(pages: { path: string; bodies: (string | undefined)[] }[], id: number): string | null {
  const first = pages.findLast((p) => p.path === `${FORUM_PATH}/${id}` && p.bodies[0] !== undefined)
  return first ? (/^# .*\n@([0-9a-f]{8}) [0-9a-f]{8}/.exec(first.bodies[0]!)?.[1] ?? null) : null
}

/** A topic's first post, from its first page saved here: who wrote it (the start of their key) and how it starts. */
export function forumOpening(pages: { path: string; bodies: (string | undefined)[] }[], id: number): { key: string; text: string } | null {
  const first = pages.findLast((p) => p.path === `${FORUM_PATH}/${id}` && p.bodies[0] !== undefined)
  const m = first && /^# .*\n@([0-9a-f]{8}) [0-9a-f]{8} ?(.*)/.exec(first.bodies[0]!)
  return m ? { key: m[1], text: m[2].trim() } : null
}

/** The latest post time on a forum page, or 0. */
export function latestPostTime(source: string): number {
  let latest = 0
  for (const m of source.matchAll(/^@[0-9a-f]{8} ([0-9a-f]{8})/gm)) latest = Math.max(latest, parseInt(m[1], 16))
  return latest
}

/** The labels of the room's forum links, which it sends without one to save bytes. */
function forumLinkLabel(href: string): string | null {
  const place = forumPlace(href)
  if (!place) return null
  if (place.kind === 'topic') return place.page > 1 ? 'Next page' : 'Open the topic'
  return place.page > 1 ? 'Older topics' : 'Forum'
}

/** A forum page's `#<id> <posts> <time> <title>` line: a topic in the list. */
const TOPIC_LINE = /^#(\d{1,4}) (\d{1,5}) ([0-9a-f]{8}) (.+)$/
/** A forum page's `@<key> <time> <text>` line: a post, by the author whose public key starts with key. A post cut at
 * the end of a chunk goes on in the next, on a line starting `+`. */
const POST_LINE = /^@([0-9a-f]{8}) ([0-9a-f]{8})(?: (.*))?$/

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
  /** A complete page's tag (see pageTag). */
  tag?: string
  /** When the room last said this copy is still its page. */
  checkedAt?: number
}

/** The answers in a room's messages, oldest first. Duplicate chunks (resends) count once. */
export function collectPages(messages: MessageLike[]): ServedPage[] {
  const groups = new Map<string, ServedPage>()
  const checks: { path: string; tag: string; at: number }[] = []
  for (const m of messages) {
    if (m.direction !== 'in') continue
    const same = parseUnchanged(m.text)
    if (same) checks.push({ ...same, at: m.receivedAt })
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
    if (p.complete) p.tag = pageTag(p.source)
  }
  pages.sort((a, b) => a.firstAt - b.firstAt)
  // "Unchanged" answers vouch for the latest complete copy with their tag.
  for (const c of checks) {
    const p = pages.findLast((x) => x.path === c.path && x.tag === c.tag)
    if (p) p.checkedAt = Math.max(p.checkedAt ?? 0, c.at)
  }
  return pages
}

export interface PageRequest {
  path: string
  /** The tag of the copy we had, when we asked the room to answer only if the page changed. */
  tag?: string
  at: number
  status?: string
}

/** Page requests sent to a room, oldest first. */
export function collectRequests(messages: MessageLike[]): PageRequest[] {
  const out: PageRequest[] = []
  for (const m of messages) {
    if (m.direction !== 'out') continue
    const r = REQUEST_RE.exec(m.text)
    if (r) out.push({ path: r[1], ...(r[2] && { tag: r[2] }), at: m.receivedAt, status: m.status })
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
  /** Forum lines, from gemtext only. */
  | 'post' | 'topic'

export interface PageElement {
  tag: PageTag
  /** Links only, and only when linkTarget accepts it. */
  href?: string
  /** A forum post: the first 4 bytes of its author's key, in hex, and when it was posted (room clock, seconds). */
  post?: { key: string; time: number }
  /** A topic in a forum's list: its id, posts, and when its latest post was made (room clock, seconds). */
  topic?: { id: number; posts: number; time: number }
  children: PageNode[]
}
export type PageNode = string | PageElement

/** A page's source as a tree: HTML when it starts with '<', gemtext otherwise. Its `%theme` line is not shown. */
export function parsePage(source: string): PageNode[] {
  const body = source
    .split('\n')
    .filter((l) => !THEME_LINE.test(l))
    .join('\n')
  return body.trimStart().startsWith('<') ? parseHtml(body) : parseGemtext(body)
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

export type PageFont = 'sans' | 'serif' | 'mono'

export interface PageTheme {
  /** Background, text, and accent (headings, links, bullets): all three, or none. */
  colors?: { bg: string; fg: string; accent: string }
  font?: PageFont
}

const THEME_LINE = /^%theme(?:[ \t]|$)/
const FONTS: readonly PageFont[] = ['sans', 'serif', 'mono']

/**
 * A page's look, from its first line like `%theme bg=#0f1f17 fg=#e6efe4 accent=#7ee2a8 font=mono`. Colours are hex
 * only (#rgb or #rrggbb) and fonts one of sans, serif and mono; anything else is ignored. Colours need a background,
 * and text or an accent too faint to read on it is replaced: text by black or white, the accent by the text colour.
 */
export function pageTheme(source: string): PageTheme | null {
  const line = source.split('\n').find((l) => THEME_LINE.test(l))
  if (!line) return null
  const opts = new Map<string, string>()
  for (const pair of line.slice(6).trim().split(/\s+/)) {
    const eq = pair.indexOf('=')
    if (eq > 0) opts.set(pair.slice(0, eq).toLowerCase(), pair.slice(eq + 1))
  }
  const theme: PageTheme = {}
  const font = opts.get('font')?.toLowerCase()
  if (FONTS.includes(font as PageFont)) theme.font = font as PageFont
  const bg = hexColor(opts.get('bg'))
  if (bg) {
    const asked = hexColor(opts.get('fg'))
    const fg = asked && contrast(asked, bg) >= 4.5 ? asked : contrast('#000000', bg) >= contrast('#ffffff', bg) ? '#000000' : '#ffffff'
    const accent = hexColor(opts.get('accent'))
    theme.colors = { bg, fg, accent: accent && contrast(accent, bg) >= 3 ? accent : fg }
  }
  return theme.colors || theme.font ? theme : null
}

/** `#rgb` or `#rrggbb` as lowercase `#rrggbb`; null for anything else. */
function hexColor(v: string | undefined): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v ?? '')
  if (!m) return null
  const h = m[1].toLowerCase()
  return `#${h.length === 3 ? [...h].map((c) => c + c).join('') : h}`
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16)
    const [r, g, bl] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

export function parseGemtext(source: string): PageNode[] {
  const out: PageNode[] = []
  let list: PageElement | null = null
  let table: string[][] | null = null
  let pre: string[] | null = null
  const endTable = () => {
    if (table) out.push(tableNode(table))
    table = null
  }
  /** The post on the line before, with its text so far: a `+` line goes on with it. */
  let post: { node: PageElement; text: string } | null = null
  for (const line of source.split('\n')) {
    if (post && line.startsWith('+')) {
      post.text += line.slice(1)
      post.node.children = parseInline(post.text)
      continue
    }
    post = null
    if (line.startsWith('```')) {
      endTable()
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
    if (line.startsWith('|')) {
      list = null
      ;(table ??= []).push(tableCells(line))
      continue
    }
    endTable()
    const item = LIST_ITEM.exec(line)
    if (item) {
      const tag = item[1] ? 'ul' : 'ol'
      const open: PageElement = list && list.tag === tag ? list : { tag, children: [] }
      if (open !== list) out.push(open)
      open.children.push({ tag: 'li', children: parseInline(item[3]) })
      list = open
      continue
    }
    list = null
    const topic = TOPIC_LINE.exec(line)
    if (topic) {
      out.push({ tag: 'topic', topic: { id: Number(topic[1]), posts: Number(topic[2]), time: parseInt(topic[3], 16) }, children: parseInline(topic[4], false) })
      continue
    }
    const postLine = POST_LINE.exec(line)
    if (postLine) {
      const node: PageElement = { tag: 'post', post: { key: postLine[1], time: parseInt(postLine[2], 16) }, children: parseInline(postLine[3] ?? '') }
      out.push(node)
      post = { node, text: postLine[3] ?? '' }
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) out.push({ tag: (['h1', 'h2', 'h3', 'h4'] as const)[heading[1].length - 1], children: parseInline(heading[2]) })
    else if (RULE.test(line)) out.push({ tag: 'hr', children: [] })
    else if (line.startsWith('=>')) {
      const m = /^=>\s*(\S+)\s*(.*)$/.exec(line)
      if (m) out.push(linkNode(m[1], m[2]))
    } else if (line.startsWith('>')) out.push({ tag: 'blockquote', children: parseInline(line.replace(/^>\s?/, '')) })
    else if (line.trim()) out.push({ tag: 'p', children: parseInline(line) })
  }
  endTable()
  if (pre) out.push({ tag: 'pre', children: [pre.join('\n')] }) // a page cut short inside a block
  return out
}

/** `* item` or `- item`, or `1. item` (or `1)`) in a numbered list. */
const LIST_ITEM = /^(?:([*-])|(\d{1,3})[.)])\s+(.*)$/
/** `---`, `***` or `___` on a line of its own. */
const RULE = /^(?:-{3,}|\*{3,}|_{3,})\s*$/

/** The cells of a table row, `| a | b |`. The closing bar is optional, and `\|` is a bar inside a cell. */
function tableCells(line: string): string[] {
  let row = line.trim().slice(1)
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1)
  return row.split(/(?<!\\)\|/).map((c) => c.trim())
}

/** Rows of cells as a table. A second row of dashes (`|---|---|`) makes the first row its header, as in markdown. */
function tableNode(rows: string[][]): PageElement {
  const head = rows.length > 1 && rows[1].every((c) => /^:?-+:?$/.test(c)) ? rows[0] : null
  const row = (cells: string[], tag: 'th' | 'td'): PageElement => ({ tag: 'tr', children: cells.map((c) => ({ tag, children: parseInline(c) })) })
  return {
    tag: 'table',
    children: [
      ...(head ? [{ tag: 'thead' as const, children: [row(head, 'th')] }] : []),
      { tag: 'tbody', children: (head ? rows.slice(2) : rows).map((r) => row(r, 'td')) },
    ],
  }
}

const WORD = /[\p{L}\p{N}]/u
const SPACE = /\s/
/** Marks a backslash shows as typed. */
const ESCAPABLE = /[\\`*_~[\]()#>|=-]/

/**
 * Inline markdown in a line: **bold**, *italic* or _italic_, `code`, ~~struck~~ and [label](/page) links. A backslash
 * shows the mark after it as typed, and a mark that isn't closed is just text, so pages without markdown read as before.
 * An underscore inside a word (snake_case) is not a mark.
 */
export function parseInline(text: string, links = true, depth = 0): PageNode[] {
  const out: PageNode[] = []
  let plain = ''
  const push = (node: PageElement) => {
    if (plain) out.push(plain)
    plain = ''
    out.push(node)
  }
  let i = 0
  while (i < text.length) {
    const c = text[i]
    const next = text[i + 1]
    if (c === '\\' && next !== undefined && ESCAPABLE.test(next)) {
      plain += next
      i += 2
      continue
    }
    if (c === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > i + 1) {
        push({ tag: 'code', children: [text.slice(i + 1, end)] })
        i = end + 1
        continue
      }
    }
    if (depth < 4) {
      const mark = (c === '*' || c === '~') && next === c ? c + c : c === '*' || (c === '_' && !WORD.test(text[i - 1] ?? '')) ? c : null
      const first = mark ? text[i + mark.length] : undefined
      if (mark && first !== undefined && !SPACE.test(first)) {
        const end = closingMark(text, mark, i + mark.length + 1)
        if (end > 0) {
          const tag = mark === '**' ? 'b' : mark === '~~' ? 's' : 'i'
          push({ tag, children: parseInline(text.slice(i + mark.length, end), links, depth + 1) })
          i = end + mark.length
          continue
        }
      }
    }
    if (c === '[' && links) {
      const close = text.indexOf('](', i + 1)
      const end = close > i ? text.indexOf(')', close + 2) : -1
      const href = end > 0 ? text.slice(close + 2, end).trim() : ''
      // The label has no brackets of its own: in [a [b](/b)](/a) the inner link is the link.
      if (end > 0 && text.indexOf(']', i + 1) === close && !text.slice(i + 1, close).includes('[') && href && !SPACE.test(href)) {
        const label = parseInline(text.slice(i + 1, close), false, depth + 1)
        push(linkTarget(href) ? { tag: 'a', href, children: label } : { tag: 'span', children: label })
        i = end + 1
        continue
      }
    }
    plain += c
    i++
  }
  if (plain) out.push(plain)
  return out
}

/** Where an inline mark opened before `from` closes, or -1. A closing mark follows text, not a space. */
function closingMark(text: string, mark: string, from: number): number {
  for (let j = text.indexOf(mark, from); j >= 0; j = text.indexOf(mark, j + 1)) {
    if (SPACE.test(text[j - 1]) || text[j - 1] === '\\') continue
    if (mark.length === 1) {
      if (text[j - 1] === mark || text[j + 1] === mark) continue // part of ** or ~~
      if (mark === '_' && WORD.test(text[j + 1] ?? '')) continue
    } else while (text[j + mark.length] === mark[0]) j++ // ***both***: bold closes at the end of the run
    return j
  }
  return -1
}

/** A `=> href label` line. Its label may have inline marks; with no label, the link shows its address as it is. */
function linkNode(href: string, label: string): PageElement {
  const children = label ? parseInline(label, false) : [forumLinkLabel(href.trim()) ?? href]
  return linkTarget(href) ? { tag: 'a', href: href.trim(), children } : { tag: 'span', children }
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

// ---------------------------------------------------------------------------
// Editing (room admins)
// ---------------------------------------------------------------------------

/** The most chunks a room serves a page in. */
export const PAGE_MAX_CHUNKS = 3
/** The longest chunk of a room's home page: one packet's 155 bytes of text less its header line, `~1/3 /`. */
export const CHUNK_BODY_MAX = 148

/** A text's size in bytes, as it goes over the air. */
export const textBytes = (s: string) => new TextEncoder().encode(s).length
const utf8Len = textBytes

export interface PageSplit {
  chunks: string[]
  /** Bytes of page text, counted as the page view and the room count them: without the chunks' header lines. */
  bytes: number
  /** 1-based numbers of the lines too long for one chunk, which had to be broken. */
  longLines: number[]
}

/**
 * A page's text in as few chunks as it takes, each at most `max` bytes. Lines stay whole where they fit, since the
 * line break between two chunks comes back when the page is put together. A line longer than a chunk is broken at a
 * space (anywhere, with none), and in gemtext the two parts show as two paragraphs.
 */
export function splitPage(source: string, max = CHUNK_BODY_MAX): PageSplit {
  const chunks: string[] = []
  const longLines: number[] = []
  let cur: string | null = null
  source.split('\n').forEach((line, i) => {
    let rest = line
    if (utf8Len(rest) > max) longLines.push(i + 1)
    for (;;) {
      if (cur !== null) {
        if (utf8Len(cur) + 1 + utf8Len(rest) <= max) {
          cur += `\n${rest}`
          return
        }
        chunks.push(cur)
        cur = null
      }
      if (utf8Len(rest) <= max) {
        cur = rest
        return
      }
      const [head, tail] = breakLine(rest, max)
      chunks.push(head)
      rest = tail
    }
  })
  if (cur !== null) chunks.push(cur)
  return { chunks, bytes: chunks.reduce((n, c) => n + utf8Len(c), 0), longLines }
}

/** The longest start of a line that fits in `max` bytes, ending before a space if it can, and the rest after it. */
function breakLine(line: string, max: number): [string, string] {
  let end = 0
  let bytes = 0
  for (const ch of line) {
    const n = utf8Len(ch)
    if (bytes + n > max) break
    bytes += n
    end += ch.length
  }
  const space = line.lastIndexOf(' ', end)
  return space > 0 ? [line.slice(0, space), line.slice(space + 1)] : [line.slice(0, end), line.slice(end)]
}

/** A page's theme as written, before any check of its contrast: what the page editor works with. */
export interface ThemeFields {
  bg?: string
  fg?: string
  accent?: string
  font?: PageFont
}

/** A page's source as its `%theme` settings and the rest of its text. */
export function splitTheme(source: string): { theme: ThemeFields; body: string } {
  const lines = source.split('\n')
  const line = lines.find((l) => THEME_LINE.test(l))
  const theme: ThemeFields = {}
  for (const pair of line?.slice(6).trim().split(/\s+/) ?? []) {
    const [key, value = ''] = pair.split('=', 2)
    const k = key.toLowerCase()
    if (k === 'bg' || k === 'fg' || k === 'accent') {
      const c = hexColor(value)
      if (c) theme[k] = c
    } else if (k === 'font' && FONTS.includes(value.toLowerCase() as PageFont)) theme.font = value.toLowerCase() as PageFont
  }
  return { theme, body: lines.filter((l) => !THEME_LINE.test(l)).join('\n') }
}

/** The `%theme` line for these settings, as short as it can be (`#abc` for `#aabbcc`), or '' for none. */
export function themeLine(t: ThemeFields): string {
  const short = (hex: string) => (/^#(.)\1(.)\2(.)\3$/i.test(hex) ? `#${hex[1]}${hex[3]}${hex[5]}` : hex).toLowerCase()
  const parts = (['bg', 'fg', 'accent'] as const).flatMap((k) => (t[k] ? [`${k}=${short(t[k])}`] : []))
  if (t.font) parts.push(`font=${t.font}`)
  return parts.length ? `%theme ${parts.join(' ')}` : ''
}

/**
 * The longest chunk of the page at `path`, in packets of `packetSize` bytes of text (155 at most, a room's setting).
 * The path is repeated at the top of every packet, `~1/3 /news` and a line break, and an upload command for any page
 * but the home page spells it out too: `web.put /news 1/3` and a line break, in the 160 bytes a command holds.
 */
export function chunkBodyMax(path: string, packetSize = 155): number {
  const n = textBytes(path)
  const served = packetSize - (6 + n)
  return Math.min(served, path === '/' ? CHUNK_BODY_MAX : 160 - (13 + n))
}

/** A path a room can store a page at: `/` and up to 23 more characters, no spaces. */
export const validPagePath = (path: string) => /^\/[\x21-\x7e]{0,23}$/.test(path)

/**
 * Console commands for a room's pages (the room server's web.* commands). The home page's leave the path out, as the
 * first version of the firmware, which served only that page, expects.
 */
export const webGetCommand = (index: number, path = '/') => (path === '/' ? `web.get ${index}` : `web.get ${path} ${index}`)
export const webPutCommand = (index: number, total: number, body: string, path = '/') =>
  path === '/' ? `web.put ${index}/${total}\n${body}` : `web.put ${path} ${index}/${total}\n${body}`
export const webRemoveCommand = (path: string) => (path === '/' ? WEB_RESET_COMMAND : `web.rm ${path}`)
export const WEB_RESET_COMMAND = 'web.reset'
export const WEB_LIST_COMMAND = 'web.list'
/** The rest of a list a room sent in parts: from the page its last reply named with "more <k>". */
export const webListCommand = (from: number) => (from ? `web.list ${from}` : WEB_LIST_COMMAND)

export interface RoomPageInfo {
  path: string
  chunks: number
  bytes: number
  /** Built into the firmware, not added by an admin. */
  builtIn: boolean
}

export interface RoomPages {
  /** Pages admins added, and how many the room keeps. */
  stored: number
  max: number
  pages: RoomPageInfo[]
  /** The list goes on: ask for it again from this page. */
  more?: number
}

/** A room's reply to `web.list`. Null for anything else. */
export function parseWebList(reply: string): RoomPages | null {
  const [head, ...lines] = reply.split('\n')
  const m = /^(\d+)\/(\d+) stored$/.exec(head.trim())
  if (!m) return null
  const pages: RoomPageInfo[] = []
  let more: number | undefined
  for (const line of lines) {
    const p = /^(\/\S*) (\d+) (\d+)( built-in)?$/.exec(line.trim())
    if (p) pages.push({ path: p[1], chunks: Number(p[2]), bytes: Number(p[3]), builtIn: !!p[4] })
    const k = /^more (\d+)$/.exec(line.trim())
    if (k) more = Number(k[1])
  }
  return { stored: Number(m[1]), max: Number(m[2]), pages, ...(more !== undefined && { more }) }
}

/** A room's reply to `web.get`: one chunk of its home page. Null for an error or a room without web pages. */
export function parseWebGet(reply: string): PageChunk | null {
  const m = /^(\d{1,2})\/(\d{1,2})\n/.exec(reply)
  if (!m) return null
  const index = Number(m[1])
  const total = Number(m[2])
  if (index < 1 || index > total || total > MAX_CHUNKS) return null
  return { index, total, path: '/', body: reply.slice(m[0].length) }
}
