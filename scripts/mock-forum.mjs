// The room server firmware's forum (examples/simple_room_server/Forum.h in the room-web-pages firmware), for the mock
// radio: the same posts, limits and expiry, and the same pages, byte for byte.

export const FORUM_BYTES = 16384
const MAX_TOPICS = 64
const TITLE_MAX = 40
const TEXT_MAX = 120
const MAX_ID = 9999
const MAX_PAGE = 99
const CHUNKS = 3
const CHUNK_MAX = 139
const REC_HDR = 11
const POST_HEAD_LEN = 18 // "@<key> <time>"

const bytes = (s) => Buffer.byteLength(s)
const hex8 = (n) => (n >>> 0).toString(16).padStart(8, '0')

/** Control characters as spaces, and the ends trimmed (of spaces and control characters), as the firmware does. */
const clean = (s) => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\x00-\x1f\x7f]/g, ' ')

export function createForum() {
  /** Posts, oldest first: { topic, key (8 hex), time, text }. A topic's first post's text is "<title>\n<text>". */
  let posts = []
  let nextId = 1
  const used = () => posts.reduce((n, p) => n + REC_HDR + bytes(p.text), 0)

  function topics() {
    const out = []
    posts.forEach((p, i) => {
      let t = out.find((x) => x.id === p.topic)
      if (!t) out.push((t = { id: p.topic, posts: 0, last: 0, first: i }))
      t.posts++
      t.last = Math.max(t.last, p.time)
    })
    return out
  }
  const exists = (id) => posts.some((p) => p.topic === id)
  const removeTopic = (id) => (posts = posts.filter((p) => p.topic !== id))
  const titleOf = (p) => (p.text.includes('\n') ? p.text.slice(0, p.text.indexOf('\n')) : p.text)

  /** Adds a post. Returns { id } or { why }, as the firmware. */
  function post(topic, key, time, input) {
    let text
    if (topic === 0) {
      const nl = input.indexOf('\n')
      const title = clean(nl >= 0 ? input.slice(0, nl) : input)
      const body = nl >= 0 ? clean(input.slice(nl + 1)) : ''
      if (bytes(title) > TITLE_MAX) return { why: `the title is over ${TITLE_MAX} bytes` }
      if (!title) return { why: 'a new topic needs a title' }
      if (bytes(body) > TEXT_MAX) return { why: `the text is over ${TEXT_MAX} bytes` }
      text = `${title}\n${body}`
    } else {
      if (!exists(topic)) return { why: 'that topic is gone: old topics make room for new ones' }
      text = clean(input)
      if (bytes(text) > TEXT_MAX) return { why: `the post is over ${TEXT_MAX} bytes` }
      if (!text) return { why: 'the post is empty' }
    }
    const need = REC_HDR + bytes(text)
    for (;;) {
      const t = topics()
      if (FORUM_BYTES - used() >= need && !(topic === 0 && t.length >= MAX_TOPICS)) break
      let quiet = null
      for (const x of t) if (x.id !== topic && (!quiet || x.last < quiet.last)) quiet = x
      if (quiet) removeTopic(quiet.id)
      else {
        const first = posts.findIndex((p) => p.topic === topic)
        const reply = posts.findIndex((p, i) => i > first && p.topic === topic)
        if (reply < 0) return { why: 'the forum is full' }
        posts.splice(reply, 1)
      }
    }
    if (topic === 0) {
      topic = nextId
      while (exists(topic)) topic = (topic % MAX_ID) + 1
      nextId = (topic % MAX_ID) + 1
    }
    posts.push({ topic, key, time, text })
    return { id: topic }
  }

  /** Removes a post for the author with that key (8 hex) or the room's admin, by the firmware's rules: { gone } (the
   * topic went with it) or { why }. */
  function removeBy(id, time, key, admin) {
    const mine = posts.filter((p) => p.topic === id)
    if (!mine.length) return { why: 'that topic is gone: old topics make room for new ones' }
    const post = mine.find((p) => p.time === time)
    if (!post) return { why: 'that post is gone' }
    if (!admin && post.key !== key) return { why: 'only its author or an admin can delete a post' }
    const first = post === mine[0]
    if (!admin && first && mine.some((p) => p.key !== mine[0].key)) return { why: 'others have replied: only an admin can delete the topic now' }
    if (first) removeTopic(id)
    else posts.splice(posts.indexOf(post), 1)
    return { gone: first }
  }

  /** Removes a post by its time; its whole topic if it is the first. */
  function removePost(id, time) {
    const i = posts.findIndex((p) => p.topic === id && p.time === time)
    if (i < 0) return false
    if (posts.findIndex((p) => p.topic === id) === i) removeTopic(id)
    else posts.splice(i, 1)
    return true
  }

  // Lines into up to 3 chunks of at most CHUNK_MAX bytes, as the firmware's Packer: chunks are Buffers.
  const packer = () => ({ chunks: [Buffer.alloc(0)], len: 0 })
  const copy = (p) => ({ chunks: [...p.chunks], len: p.len })
  const room = (p) => (p.len > 0 ? CHUNK_MAX - p.len - 1 : CHUNK_MAX)
  function put(p, line, prefix = '') {
    const last = p.chunks.length - 1
    p.chunks[last] = Buffer.concat([p.chunks[last], Buffer.from(p.len > 0 ? '\n' : ''), Buffer.from(prefix), line])
    p.len = p.chunks[last].length
  }
  function next(p) {
    if (p.chunks.length === CHUNKS) return false
    p.chunks.push(Buffer.alloc(0))
    p.len = 0
    return true
  }
  const roomFor = (p, r) => r === 0 || p.chunks.length < CHUNKS || room(p) >= r
  function add(p, line) {
    if (line.length > room(p) && !next(p)) return false
    put(p, line)
    return true
  }
  const fits = (p, line, r) => {
    const q = copy(p)
    return add(q, line) && roomFor(q, r)
  }
  // Where a line can be cut to fill what is left of this chunk, or 0 (see the firmware).
  function cut(p, line) {
    let f = room(p)
    if (f >= line.length) return 0
    while (f > 0 && (line[f] & 0xc0) === 0x80) f--
    while (f > 0 && line[f - 1] === 0x20) f--
    return f >= POST_HEAD_LEN + 2 ? f : 0
  }
  function addPost(p, line, r) {
    const q = copy(p)
    const f = line.length <= room(q) ? 0 : cut(q, line)
    if (line.length <= room(q)) put(q, line)
    else if (!next(q)) return false
    else put(q, f ? line.subarray(f) : line, f ? '+' : '')
    if (!roomFor(q, r)) return false
    if (line.length <= room(p)) put(p, line)
    else if (f) {
      put(p, line.subarray(0, f))
      next(p)
      put(p, line.subarray(f), '+')
    } else {
      next(p)
      put(p, line)
    }
    return true
  }
  const done = (p) => (p.len > 0 ? p.chunks : p.chunks.slice(0, -1)).map((c) => c.toString())

  function postLine(p, first) {
    let text = p.text
    if (first) text = p.text.includes('\n') ? p.text.slice(p.text.indexOf('\n') + 1) : ''
    return `@${p.key} ${hex8(p.time)}${text ? ` ${text}` : ''}`
  }

  const topicPath = (id, k) => (k <= 1 ? `/b/${id}` : `/b/${id}/${k}`)
  const nextLink = (id, k) => Buffer.from(`=> ${topicPath(id, k)}`)

  /** The pages of a topic, each its chunks: the title on the first page only, posts packed and cut across chunks, and a
   * link to the next page on all but the last. */
  function topicPages(id) {
    const mine = posts.filter((p) => p.topic === id)
    const pages = []
    let p = packer()
    add(p, Buffer.from(`# ${titleOf(mine[0])}`))
    mine.forEach((post, i) => {
      const line = Buffer.from(postLine(post, i === 0))
      const more = i + 1 < mine.length
      if (!addPost(p, line, more ? nextLink(id, pages.length + 2).length : 0)) {
        add(p, nextLink(id, pages.length + 2))
        pages.push(done(p))
        p = packer()
        addPost(p, line, more ? nextLink(id, pages.length + 2).length : 0)
      }
    })
    pages.push(done(p))
    return pages
  }

  function listPages() {
    const t = topics().sort((a, b) => b.last - a.last || b.first - a.first)
    const pages = []
    let p = packer()
    if (!t.length) add(p, Buffer.from('No topics yet.'))
    t.forEach((x, i) => {
      const line = Buffer.from(`#${x.id} ${x.posts} ${hex8(x.last)} ${titleOf(posts[x.first])}`)
      const more = Buffer.from(`=> /b/p${pages.length + 2}`)
      if (!fits(p, line, i + 1 < t.length ? more.length : 0)) {
        add(p, more)
        pages.push(done(p))
        p = packer()
      }
      add(p, line)
    })
    pages.push(done(p))
    return pages
  }

  /** What a forum path asks for, or null outside the forum: { topic (0: the list, -1: no such page), page }. */
  function parsePath(path) {
    if (path !== '/b' && !path.startsWith('/b/')) return null
    if (path === '/b') return { topic: 0, page: 1 }
    const num = (s, max) => (/^\d{1,5}$/.test(s) && Number(s) <= max ? Number(s) : -1)
    const rest = path.slice(3)
    if (rest.startsWith('p')) {
      const page = num(rest.slice(1), MAX_PAGE)
      return { topic: page < 1 ? -1 : 0, page }
    }
    const [a, b, ...more] = rest.split('/')
    const topic = num(a, MAX_ID)
    const page = b === undefined ? 1 : num(b, MAX_PAGE)
    return { topic: topic < 1 || page < 1 || more.length ? -1 : topic, page }
  }

  /** The chunks of the page at a forum path. */
  function page(path) {
    const at = parsePath(path)
    let pages = null
    if (at?.topic === 0) pages = listPages()
    else if (at?.topic > 0 && exists(at.topic)) pages = topicPages(at.topic)
    return pages?.[at.page - 1] ?? ['# Not here\nThat page is gone: old topics make room for new ones.\n=> /b Forum']
  }

  return {
    post,
    removeBy,
    removePost,
    removeTopic,
    clear: () => ((posts = []), (nextId = 1)),
    parsePath,
    page,
    exists,
    lastPagePath: (id) => topicPath(id, topicPages(id).length),
    stats: () => ({ topics: topics().length, posts: posts.length, used: used() }),
    topicIds: () => topics().map((t) => t.id),
  }
}
