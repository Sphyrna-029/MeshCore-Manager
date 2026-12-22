import { describe, expect, it } from 'vitest'
import {
  forumPlace,
  forumPrevious,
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

// A topic page and a list page as the room firmware's Forum.h makes them (checked against its output).
const TOPIC_PAGE = [
  '# Water tower repeater down?',
  '@a1b2c3d4 6949500c Anyone else lost the water tower? Nothing since 9am.',
  '@e5f6a7b8 69495e1c Yes, power is **out** on the east side.',
  '=> /b Forum',
].join('\n')
const LIST_PAGE = ['#2 1 69495e80 Range day Saturday', '#1 2 69495e1c Water tower repeater down?', '=> /b/p2 Older topics'].join('\n')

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
    expect(parsePostReply('~+ /b/12/2')).toEqual({ ok: true, path: '/b/12/2' })
    expect(parsePostReply('~! /b/9 that topic is gone: old topics make room for new ones')).toEqual({
      ok: false,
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
})

describe('forum pages', () => {
  it('shows posts with their author key and time, and their text as inline markdown', () => {
    const tree = parsePage(TOPIC_PAGE)
    expect((tree[0] as PageElement).tag).toBe('h1')
    const posts = tree.filter((n): n is PageElement => typeof n !== 'string' && n.tag === 'post')
    expect(posts.map((p) => p.post)).toEqual([
      { key: 'a1b2c3d4', time: 0x6949500c },
      { key: 'e5f6a7b8', time: 0x69495e1c },
    ])
    expect(posts[1].children).toContainEqual({ tag: 'b', children: ['out'] })
    expect((tree.at(-1) as PageElement).tag).toBe('a')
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

  it('leaves headings and other lines that only look like forum lines alone', () => {
    const tree = parsePage('# Heading\n#12 not a topic\n@someone hi\n@a1b2c3d4 6949500 short time') as PageElement[]
    expect(tree.map((n) => n.tag)).toEqual(['h1', 'p', 'p', 'p'])
  })
})
