import { describe, expect, it } from 'vitest'
import { isUnread, markSeen, useForumSeen } from '@/store/forumSeen'
import {
  deletedPath,
  deleteRequest,
  forumPlace,
  forumPrevious,
  forumTitle,
  forumStarter,
  forumOpening,
  forumTopicInfo,
  latestPostTime,
  isForumPath,
  isPageTraffic,
  parsePage,
  parsePostReply,
  postedPath,
  replyRequest,
  textBytes,
  topicRequest,
  topicTextMax,
  type PageElement,
} from './webpage'

// A topic page's chunks and a list page as the room firmware's Forum.h makes them (the mock radio's copy of it, which
// matches the firmware byte for byte). Two posts are cut at the end of a chunk and go on after a "+".
const TOPIC_CHUNKS = [
  '# Water tower repeater down?\n@a1b2c3d4 6949500c Anyone else lost the water tower? Nothing since 9am, and the east side has been quiet all d',
  '+ay long.\n@e5f6a7b8 69495e1c Yes, power is **out** on the east side. The utility says it should be back by six, so it will come back with i',
  '+t.\n@c0ffee11 69495e80 Same here. Café on Main has power though, if anyone needs to charge a radio.\n@a1b2c3d4 69495ee4 Thanks all.',
]
const TOPIC_PAGE = TOPIC_CHUNKS.join('\n')
const LIST_PAGE = ['#2 1 69495e80 Range day Saturday', '#1 2 69495e1c Water tower repeater down?', '=> /b/p2'].join('\n')

describe('forum paths', () => {
  it('links back from a later page, as the room links only forward', () => {
    expect(forumPrevious(forumPlace('/b')!)).toBeNull()
    expect(forumPrevious(forumPlace('/b/12')!)).toBeNull()
    expect(forumPrevious(forumPlace('/b/12/2')!)).toEqual({ path: '/b/12', label: 'Earlier posts' })
    expect(forumPrevious(forumPlace('/b/12/3')!)).toEqual({ path: '/b/12/2', label: 'Earlier posts' })
    expect(forumPrevious(forumPlace('/b/p2')!)).toEqual({ path: '/b', label: 'Newer topics' })
    expect(forumPrevious(forumPlace('/b/p3')!)).toEqual({ path: '/b/p2', label: 'Newer topics' })
  })

  it('knows the pages of the topics and of each topic', () => {
    expect(forumPlace('/b')).toEqual({ kind: 'topics', page: 1 })
    expect(forumPlace('/b/p3')).toEqual({ kind: 'topics', page: 3 })
    expect(forumPlace('/b/12')).toEqual({ kind: 'topic', id: 12, page: 1 })
    expect(forumPlace('/b/12/2')).toEqual({ kind: 'topic', id: 12, page: 2 })
    for (const p of ['/', '/bx', '/b/', '/b/x', '/b/12/', '/b/12345', '/b/p', '/c/b']) expect(forumPlace(p)).toBeNull()
    expect(isForumPath('/b/x')).toBe(true)
    expect(isForumPath('/bx')).toBe(false)
  })
})

describe('forum posts', () => {
  it('puts a reply on one line, and a new topic as its title then its text', () => {
    expect(replyRequest(12, '  Yes,\nme too  ')).toBe('POST /b/12 Yes, me too')
    expect(topicRequest(' Range day ', 'Sunday\n10am')).toBe('POST /b Range day\nSunday 10am')
    expect(topicRequest('Title only', '')).toBe('POST /b Title only\n')
  })

  it("keeps a new topic's request within one message", () => {
    expect(topicTextMax('short')).toBe(120)
    const title = 'x'.repeat(40)
    expect(topicTextMax(title)).toBe(160 - textBytes(`POST /b ${title}\n`))
    expect(textBytes(topicRequest(title, 'y'.repeat(topicTextMax(title))))).toBe(160)
  })

  it("reads the room's answers, and keeps posts and answers out of the chat", () => {
    expect(parsePostReply('~+ /b/12/2')).toEqual({ kind: 'posted', path: '/b/12/2' })
    expect(parsePostReply('~- /b/12')).toEqual({ kind: 'deleted', path: '/b/12' })
    expect(parsePostReply('~- /b')).toEqual({ kind: 'deleted', path: '/b' })
    expect(parsePostReply('~! /b/9 that topic is gone: old topics make room for new ones')).toEqual({
      kind: 'refused',
      path: '/b/9',
      why: 'that topic is gone: old topics make room for new ones',
    })
    expect(parsePostReply('~+ nothing')).toBeNull()
    expect(postedPath('POST /b/12 hi')).toBe('/b/12')
    expect(postedPath('POST me a card')).toBeNull()
    expect(isPageTraffic({ direction: 'out', text: 'POST /b Hi\nthere' })).toBe(true)
    expect(isPageTraffic({ direction: 'in', text: '~+ /b/3' })).toBe(true)
    expect(isPageTraffic({ direction: 'in', text: '~! /b this login is read only: log in with the password to post' })).toBe(true)
    expect(isPageTraffic({ direction: 'in', text: 'POST /b hi' })).toBe(false)
  })

  it('deletes a post by its topic and time, in hex as the pages show it', () => {
    expect(deleteRequest(12, 0x69495e1c)).toBe('DEL /b/12 69495e1c')
    expect(deleteRequest(3, 0x1f)).toBe('DEL /b/3 0000001f')
    expect(deletedPath('DEL /b/12 69495e1c')).toBe('/b/12')
    expect(deletedPath('DEL everything')).toBeNull()
    expect(isPageTraffic({ direction: 'out', text: 'DEL /b/12 69495e1c' })).toBe(true)
    expect(isPageTraffic({ direction: 'in', text: '~- /b/12' })).toBe(true)
  })
})

describe('forum pages', () => {
  it('shows posts with their author key and time, and their text as inline markdown', () => {
    const tree = parsePage(TOPIC_PAGE)
    expect((tree[0] as PageElement).tag).toBe('h1')
    const posts = tree.filter((n): n is PageElement => typeof n !== 'string' && n.tag === 'post')
    expect(posts.map((p) => p.post)).toEqual([
      { key: 'a1b2c3d4', time: 0x6949500c },
      { key: 'e5f6a7b8', time: 0x69495e1c },
      { key: 'c0ffee11', time: 0x69495e80 },
      { key: 'a1b2c3d4', time: 0x69495ee4 },
    ])
    expect(posts[1].children).toContainEqual({ tag: 'b', children: ['out'] })
  })

  it('joins a post cut at the end of a chunk with the rest of it, after the "+"', () => {
    const posts = (parsePage(TOPIC_PAGE) as PageElement[]).filter((n) => n.tag === 'post')
    expect(posts[0].children).toEqual(['Anyone else lost the water tower? Nothing since 9am, and the east side has been quiet all day long.'])
    expect(posts[1].children.at(-1)).toBe(' on the east side. The utility says it should be back by six, so it will come back with it.')
    // Bold cut in two still works: the post is joined before its markdown is read.
    const [cut] = parsePage('@a1b2c3d4 6949500c it is **ou\n+t** now') as PageElement[]
    expect(cut.children).toEqual(['it is ', { tag: 'b', children: ['out'] }, ' now'])
    // A "+" line anywhere else is a paragraph.
    expect((parsePage('# Hi\n+1 for this') as PageElement[]).map((n) => n.tag)).toEqual(['h1', 'p'])
  })

  it("labels the room's forum links, which it sends without one", () => {
    const label = (line: string) => (parsePage(line) as PageElement[])[0].children
    expect(label('=> /b/12/3')).toEqual(['Next page'])
    expect(label('=> /b/p2')).toEqual(['Older topics'])
    expect(label('=> /b')).toEqual(['Forum'])
    expect(label('=> /b/12/3 Read on')).toEqual(['Read on'])
    expect(label('=> /news')).toEqual(['/news'])
  })

  it("finds a topic's title for its later pages, which leave it out", () => {
    const page = (path: string, text: string) => ({ path, bodies: [text] })
    expect(forumTitle([page('/b', LIST_PAGE)], 1)).toBe('Water tower repeater down?')
    expect(forumTitle([page('/b/1', TOPIC_CHUNKS[0])], 1)).toBe('Water tower repeater down?')
    expect(forumTitle([page('/b/1/2', '@a1b2c3d4 6949500c hi')], 1)).toBeNull()
    expect(forumTitle([page('/b', LIST_PAGE)], 7)).toBeNull()
    // The latest saved answer wins: the topic list may have an older copy.
    expect(forumTitle([page('/b/1', '# Old title\n@a1b2c3d4 6949500c hi'), page('/b/1', '# New title\n@a1b2c3d4 6949500c hi')], 1)).toBe('New title')
  })

  it("finds a topic's posts and latest time from a saved list of topics", () => {
    const page = (path: string, text: string) => ({ path, bodies: [text] })
    expect(forumTopicInfo([page('/b', LIST_PAGE)], 1)).toEqual({ posts: 2, time: 0x69495e1c })
    expect(forumTopicInfo([page('/b/p2', '#12 7 69495e80 Old one')], 12)).toEqual({ posts: 7, time: 0x69495e80 })
    // Not topic 21, and not a topic's own page.
    expect(forumTopicInfo([page('/b', '#21 4 69495e80 Other')], 2)).toBeNull()
    expect(forumTopicInfo([page('/b/1', TOPIC_PAGE)], 1)).toBeNull()
    // The latest saved list wins.
    expect(forumTopicInfo([page('/b', LIST_PAGE), page('/b', '#1 3 69495ee4 Water tower repeater down?')], 1)).toEqual({ posts: 3, time: 0x69495ee4 })
  })

  it("finds who started a topic from its first page", () => {
    const page = (path: string, text: string) => ({ path, bodies: [text] })
    expect(forumStarter([page('/b/1', TOPIC_CHUNKS[0])], 1)).toBe('a1b2c3d4')
    expect(forumStarter([page('/b/1', '# Quiet\n@c0ffee11 6949500c')], 1)).toBe('c0ffee11')
    expect(forumStarter([page('/b/1/2', '@e5f6a7b8 6949500c hi')], 1)).toBeNull()
    expect(forumStarter([page('/b/1', '# Not here\nThat page is gone.')], 1)).toBeNull()
    expect(forumStarter([{ path: '/b/1', bodies: [undefined, '@e5f6a7b8 6949500c hi'] }], 1)).toBeNull()
  })

  it("finds how a topic starts, for the list of topics", () => {
    const page = (path: string, text: string) => ({ path, bodies: [text] })
    expect(forumOpening([page('/b/3', '# Range day\n@a1b2c3d4 6949500c Sunday at 10, by the lake?\n@e5f6a7b8 6949600c count me in')], 3)).toEqual({
      key: 'a1b2c3d4',
      text: 'Sunday at 10, by the lake?',
    })
    expect(forumOpening([page('/b/3', '# Quiet\n@c0ffee11 6949500c')], 3)).toEqual({ key: 'c0ffee11', text: '' })
    expect(forumOpening([page('/b/3/2', '@e5f6a7b8 6949500c hi')], 3)).toBeNull()
  })

  it("shows a topic's first post with no text, when it has none", () => {
    const [post] = parsePage('@a1b2c3d4 6949500c') as PageElement[]
    expect(post).toMatchObject({ tag: 'post', children: [] })
  })

  it('lists topics with their posts and latest time, titles without links', () => {
    const tree = parsePage(LIST_PAGE) as PageElement[]
    expect(tree.slice(0, 2).map((t) => t.topic)).toEqual([
      { id: 2, posts: 1, time: 0x69495e80 },
      { id: 1, posts: 2, time: 0x69495e1c },
    ])
    const [linked] = parsePage('#3 1 69495e80 See [this](/a)') as PageElement[]
    expect(linked.children).toEqual(['See [this](/a)'])
  })

  it('knows the latest post on a page, to mark a topic read', () => {
    expect(latestPostTime(TOPIC_PAGE)).toBe(0x69495ee4)
    expect(latestPostTime('# Not here')).toBe(0)
  })

  it('leaves headings and other lines that only look like forum lines alone', () => {
    const tree = parsePage('# Heading\n#12 not a topic\n@someone hi\n@a1b2c3d4 6949500 short time') as PageElement[]
    expect(tree.map((n) => n.tag)).toEqual(['h1', 'p', 'p', 'p'])
  })
})

describe('unread topics', () => {
  it("marks a topic unread until its latest post has been seen here, room by room", () => {
    useForumSeen.setState({ rooms: {} })
    const room = () => useForumSeen.getState().rooms['c:room']
    expect(isUnread(room(), 1, 100)).toBe(true)
    markSeen('c:room', 1, 90)
    expect(isUnread(room(), 1, 100)).toBe(true)
    markSeen('c:room', 1, 100)
    expect(isUnread(room(), 1, 100)).toBe(false)
    markSeen('c:room', 1, 50) // an earlier page doesn't take it back
    expect(isUnread(room(), 1, 100)).toBe(false)
    expect(isUnread(room(), 1, 101)).toBe(true)
    expect(isUnread(useForumSeen.getState().rooms['c:other'], 1, 100)).toBe(true)
  })

  it('keeps only the most recently seen topics of a room', () => {
    useForumSeen.setState({ rooms: {} })
    for (let id = 1; id <= 310; id++) markSeen('c:room', id, 1000 + id)
    const kept = useForumSeen.getState().rooms['c:room']
    expect(Object.keys(kept)).toHaveLength(300)
    expect(kept[1]).toBeUndefined()
    expect(kept[310]).toBe(1310)
  })
})
