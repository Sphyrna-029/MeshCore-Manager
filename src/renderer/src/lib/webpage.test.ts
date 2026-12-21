import { describe, expect, it } from 'vitest'
import {
  CHUNK_BODY_MAX,
  collectPages,
  collectRequests,
  contrast,
  decodeEntities,
  isPageTraffic,
  pageRequest,
  pageTag,
  parseUnchanged,
  linkTarget,
  parseChunk,
  parseGemtext,
  parseInline,
  parseHtml,
  pageTheme,
  parsePage,
  chunkBodyMax,
  parseWebGet,
  parseWebList,
  webListCommand,
  requestedPath,
  validPagePath,
  webGetCommand,
  webRemoveCommand,
  splitPage,
  splitTheme,
  themeLine,
  webPutCommand,
  type MessageLike,
  type PageNode,
} from './webpage'

const chunk = (i: number, n: number, path: string, body: string) => `~${i}/${n} ${path}\n${body}`
const inMsg = (text: string, senderTimestamp: number, receivedAt: number): MessageLike => ({ direction: 'in', text, senderTimestamp, receivedAt })

/** The text of a tree, for short assertions. */
const text = (nodes: PageNode[]): string => nodes.map((n) => (typeof n === 'string' ? n : text(n.children))).join('')

describe('requests and chunks', () => {
  it('reads a page request', () => {
    expect(requestedPath('GET /')).toBe('/')
    expect(requestedPath('GET /about')).toBe('/about')
    expect(requestedPath('get /')).toBeNull()
    expect(requestedPath('GET / please')).toBeNull()
    expect(requestedPath('Hello')).toBeNull()
  })

  it('reads a chunk header', () => {
    expect(parseChunk(chunk(2, 3, '/', '## How\nbody'))).toEqual({ index: 2, total: 3, path: '/', body: '## How\nbody' })
    expect(parseChunk('~0/3 /\nx')).toBeNull()
    expect(parseChunk('~4/3 /\nx')).toBeNull()
    expect(parseChunk('~1/3 about\nx')).toBeNull()
    expect(parseChunk('~1/3 /')).toBeNull() // no header line end
    expect(parseChunk('just a post')).toBeNull()
  })

  it('tells page traffic from chat', () => {
    expect(isPageTraffic({ direction: 'in', text: chunk(1, 1, '/', 'x') })).toBe(true)
    expect(isPageTraffic({ direction: 'out', text: 'GET /' })).toBe(true)
    expect(isPageTraffic({ direction: 'in', text: 'GET /' })).toBe(false)
    expect(isPageTraffic({ direction: 'out', text: 'hello' })).toBe(false)
  })
})

describe('collectPages', () => {
  it('groups one answer by timestamp, in chunk order, whatever order they arrive in', () => {
    const pages = collectPages([
      inMsg(chunk(2, 3, '/', 'two'), 1001, 20),
      inMsg(chunk(1, 3, '/', 'one'), 1000, 10),
      inMsg(chunk(3, 3, '/', 'three'), 1002, 30),
    ])
    expect(pages).toHaveLength(1)
    expect(pages[0]).toMatchObject({ path: '/', total: 3, received: 3, complete: true, firstAt: 10, lastAt: 30, source: 'one\ntwo\nthree', bytes: 11 })
  })

  it('keeps two answers to the same path apart, and counts a resent chunk once', () => {
    const pages = collectPages([
      inMsg(chunk(1, 2, '/', 'old'), 500, 1),
      inMsg(chunk(1, 2, '/', 'new'), 900, 5),
      inMsg(chunk(1, 2, '/', 'new'), 900, 6),
      inMsg(chunk(2, 2, '/', 'tail'), 901, 7),
    ])
    expect(pages.map((p) => [p.source, p.received, p.complete])).toEqual([
      ['old', 1, false],
      ['new\ntail', 2, true],
    ])
  })

  it('ignores posts and our own messages', () => {
    expect(collectPages([inMsg('hello', 1, 1), { ...inMsg(chunk(1, 1, '/', 'x'), 1, 1), direction: 'out' }])).toEqual([])
  })

  it('marks a copy the room says is unchanged, and only that copy', () => {
    const tag = pageTag('one\ntwo')
    const pages = collectPages([
      inMsg(chunk(1, 2, '/', 'one'), 100, 10),
      inMsg(chunk(2, 2, '/', 'two'), 101, 11),
      inMsg(`~= / ${tag}`, 200, 50),
      inMsg('~= /other 00000000', 300, 60),
      inMsg(`~= / ${pageTag('something else')}`, 400, 70),
    ])
    expect(pages).toHaveLength(1)
    expect(pages[0]).toMatchObject({ tag, checkedAt: 50, lastAt: 11 })
  })

  it('lists requests, with the tag of the copy we had', () => {
    expect(
      collectRequests([{ direction: 'out', text: 'GET /b 0123abcd', senderTimestamp: 0, receivedAt: 1 }]),
    ).toEqual([{ path: '/b', tag: '0123abcd', at: 1 }])
  })

  it('lists requests', () => {
    expect(
      collectRequests([
        { direction: 'out', text: 'GET /b', senderTimestamp: 0, receivedAt: 9, status: 'delivered' },
        { direction: 'out', text: 'hi', senderTimestamp: 0, receivedAt: 5 },
        { direction: 'out', text: 'GET /', senderTimestamp: 0, receivedAt: 2, status: 'sent' },
      ]),
    ).toEqual([
      { path: '/', at: 2, status: 'sent' },
      { path: '/b', at: 9, status: 'delivered' },
    ])
  })
})

describe('linkTarget', () => {
  it('accepts page paths and web addresses', () => {
    expect(linkTarget('/about')).toEqual({ kind: 'page', path: '/about' })
    expect(linkTarget('https://meshcore.io/x?y=1')).toEqual({ kind: 'web', url: 'https://meshcore.io/x?y=1' })
    expect(linkTarget('docs.meshcore.io')).toEqual({ kind: 'web', url: 'https://docs.meshcore.io' })
    expect(linkTarget('github.com/meshcore-dev/MeshCore')).toEqual({ kind: 'web', url: 'https://github.com/meshcore-dev/MeshCore' })
  })

  it('refuses everything else', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'about', 'mailto:a@b.c', '/a b', 'http://x"onmouseover=1', ''])
      expect(linkTarget(bad)).toBeNull()
  })
})

describe('parseGemtext', () => {
  it('reads headings, lists, links, quotes and preformatted text', () => {
    const nodes = parseGemtext('# Title\nText\n* one\n* two\n=> /about About\n=> docs.meshcore.io\n> quote\n```\na|b\n```\n## Sub')
    expect(nodes).toEqual([
      { tag: 'h1', children: ['Title'] },
      { tag: 'p', children: ['Text'] },
      { tag: 'ul', children: [{ tag: 'li', children: ['one'] }, { tag: 'li', children: ['two'] }] },
      { tag: 'a', href: '/about', children: ['About'] },
      { tag: 'a', href: 'docs.meshcore.io', children: ['docs.meshcore.io'] },
      { tag: 'blockquote', children: ['quote'] },
      { tag: 'pre', children: ['a|b'] },
      { tag: 'h2', children: ['Sub'] },
    ])
  })

  it('shows a link it cannot follow as text', () => {
    expect(parseGemtext('=> javascript:alert(1) Click')).toEqual([{ tag: 'span', children: ['Click'] }])
  })

  it('closes a preformatted block that was cut short', () => {
    expect(parseGemtext('```\nX')).toEqual([{ tag: 'pre', children: ['X'] }])
  })

  it('reads markdown lists, small headings and rules', () => {
    expect(parseGemtext('- a\n* b\n1. one\n2) two\n#### Small\n---\n***\nafter')).toEqual([
      { tag: 'ul', children: [{ tag: 'li', children: ['a'] }, { tag: 'li', children: ['b'] }] },
      { tag: 'ol', children: [{ tag: 'li', children: ['one'] }, { tag: 'li', children: ['two'] }] },
      { tag: 'h4', children: ['Small'] },
      { tag: 'hr', children: [] },
      { tag: 'hr', children: [] },
      { tag: 'p', children: ['after'] },
    ])
  })

  it('reads tables, with a header when the second row is dashes', () => {
    const td = (t: string) => ({ tag: 'td', children: [t] })
    expect(parseGemtext('| Freq | SF |\n|---|:-:|\n| 910.525 | 7 |\n| a \\| b |')).toEqual([
      {
        tag: 'table',
        children: [
          { tag: 'thead', children: [{ tag: 'tr', children: [{ tag: 'th', children: ['Freq'] }, { tag: 'th', children: ['SF'] }] }] },
          { tag: 'tbody', children: [{ tag: 'tr', children: [td('910.525'), td('7')] }, { tag: 'tr', children: [td('a | b')] }] },
        ],
      },
    ])
    expect(parseGemtext('|a|b\ntext')).toEqual([
      { tag: 'table', children: [{ tag: 'tbody', children: [{ tag: 'tr', children: [td('a'), td('b')] }] }] },
      { tag: 'p', children: ['text'] },
    ])
  })

  it('keeps lines that only look like markdown as they were', () => {
    for (const line of ['*not a bullet*', '-5 dBm', '2024. A year', 'a | b', '-- two dashes', '1.5 km']) {
      expect(parseGemtext(line)[0]).toMatchObject({ tag: 'p' })
    }
  })

  it('reads inline marks in headings, items, quotes, cells and link labels', () => {
    expect(parseGemtext('# **Big** news\n* `code`\n> *said*\n=> /x **Go**\n=> /y')).toEqual([
      { tag: 'h1', children: [{ tag: 'b', children: ['Big'] }, ' news'] },
      { tag: 'ul', children: [{ tag: 'li', children: [{ tag: 'code', children: ['code'] }] }] },
      { tag: 'blockquote', children: [{ tag: 'i', children: ['said'] }] },
      { tag: 'a', href: '/x', children: [{ tag: 'b', children: ['Go'] }] },
      { tag: 'a', href: '/y', children: ['/y'] },
    ])
  })
})

describe('parseInline', () => {
  it('reads bold, italic, code, strikethrough and links', () => {
    expect(parseInline('**b** *i* _i_ `c` ~~s~~ [home](/) [web](meshcore.io)')).toEqual([
      { tag: 'b', children: ['b'] },
      ' ',
      { tag: 'i', children: ['i'] },
      ' ',
      { tag: 'i', children: ['i'] },
      ' ',
      { tag: 'code', children: ['c'] },
      ' ',
      { tag: 's', children: ['s'] },
      ' ',
      { tag: 'a', href: '/', children: ['home'] },
      ' ',
      { tag: 'a', href: 'meshcore.io', children: ['web'] },
    ])
  })

  it('nests marks, and reads ***both***', () => {
    expect(parseInline('**bold *and italic***')).toEqual([{ tag: 'b', children: ['bold ', { tag: 'i', children: ['and italic'] }] }])
    expect(parseInline('***x***')).toEqual([{ tag: 'b', children: [{ tag: 'i', children: ['x'] }] }])
    expect(parseInline('[**go** now](/g)')).toEqual([{ tag: 'a', href: '/g', children: [{ tag: 'b', children: ['go'] }, ' now'] }])
  })

  it('leaves text without closed marks as it is', () => {
    for (const t of ['5 * 3 * 2', 'snake_case_name', '*.txt and *.md', '** not bold**', 'a ~ b ~ c', '[Town]', '[Town] (north)', '`', 'x_y', 'see [a](has space)']) {
      expect(parseInline(t)).toEqual([t])
    }
  })

  it('shows escaped marks as typed, and keeps code as it is', () => {
    expect(parseInline('\\*not italic\\* \\[x](y)')).toEqual(['*not italic* [x](y)'])
    expect(parseInline('`**raw**`')).toEqual([{ tag: 'code', children: ['**raw**'] }])
  })

  it("doesn't follow a link it can't open, and puts no link inside a link", () => {
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ tag: 'span', children: ['x'] }, ')'])
    expect(parseInline('[a [b](/b)](/a)')).toEqual(['[a ', { tag: 'a', href: '/b', children: ['b'] }, '](/a)'])
  })
})

describe('parseHtml', () => {
  it('keeps allowed structure and decodes entities', () => {
    expect(parseHtml('<h1>Hi &amp; bye</h1><p>A <b>bold</b> <a href="/x">link</a></p>')).toEqual([
      { tag: 'h1', children: ['Hi & bye'] },
      { tag: 'p', children: ['A ', { tag: 'b', children: ['bold'] }, ' ', { tag: 'a', href: '/x', children: ['link'] }] },
    ])
  })

  it('drops scripts, styles and frames with their content', () => {
    const nodes = parseHtml('<p>a</p><script>alert(1)</script><style>p{}</style><iframe src="x">y</iframe><SCRIPT >x</SCRIPT><p>b</p>')
    expect(nodes).toEqual([
      { tag: 'p', children: ['a'] },
      { tag: 'p', children: ['b'] },
    ])
  })

  it('drops every attribute but a safe href', () => {
    const nodes = parseHtml('<p onclick="x()" style="color:red">t</p><a href="javascript:alert(1)">bad</a><a href=\'docs.meshcore.io\' onmouseover=x>ok</a><img src=x onerror=alert(1)>')
    expect(nodes).toEqual([
      { tag: 'p', children: ['t'] },
      { tag: 'span', children: ['bad'] },
      { tag: 'a', href: 'docs.meshcore.io', children: ['ok'] },
    ])
  })

  it('keeps the text of unknown tags and reads structural ones as blocks', () => {
    expect(parseHtml('<font color=red>red</font><section><p>s</p></section>')).toEqual([
      'red',
      { tag: 'div', children: [{ tag: 'p', children: ['s'] }] },
    ])
  })

  it('closes list items and paragraphs the way browsers do, and survives broken markup', () => {
    expect(parseHtml('<ul><li>a<li>b</ul><p>one<p>two')).toEqual([
      { tag: 'ul', children: [{ tag: 'li', children: ['a'] }, { tag: 'li', children: ['b'] }] },
      { tag: 'p', children: ['one'] },
      { tag: 'p', children: ['two'] },
    ])
    expect(text(parseHtml('a < b <!-- c --> d </p></div> <br> e'))).toBe('a < b  d  e')
  })

  it('never nests deeper than its limit', () => {
    const depth = (nodes: PageNode[]): number => Math.max(0, ...nodes.map((n) => (typeof n === 'string' ? 0 : 1 + depth(n.children))))
    expect(depth(parseHtml('<div>'.repeat(200) + 'x'))).toBeLessThanOrEqual(25)
  })

  it('decodes numeric entities and refuses bad code points', () => {
    expect(decodeEntities('&#65;&#x42;&#xD800;&bogus;')).toBe('AB�&bogus;')
  })
})

describe('parsePage', () => {
  it('picks HTML or gemtext from the first character', () => {
    expect(parsePage('  <p>x</p>\n<p>y</p>')).toEqual([{ tag: 'p', children: ['x'] }, { tag: 'p', children: ['y'] }])
    expect(parsePage('# x')).toEqual([{ tag: 'h1', children: ['x'] }])
  })
})

describe('pageTheme', () => {
  it('reads colours and a font, and keeps the line off the page', () => {
    const src = '%theme bg=#0f1f17 fg=#E6EFE4 accent=#7ee2a8 font=mono\n# Hi\nHello'
    expect(pageTheme(src)).toEqual({ colors: { bg: '#0f1f17', fg: '#e6efe4', accent: '#7ee2a8' }, font: 'mono' })
    expect(parsePage(src)).toEqual([{ tag: 'h1', children: ['Hi'] }, { tag: 'p', children: ['Hello'] }])
  })

  it('expands short hex and works above an HTML page', () => {
    const src = '%theme bg=#123 font=serif\n<p>Hi</p>'
    expect(pageTheme(src)).toEqual({ colors: { bg: '#112233', fg: '#ffffff', accent: '#ffffff' }, font: 'serif' })
    expect(parsePage(src)).toEqual([{ tag: 'p', children: ['Hi'] }])
  })

  it('ignores anything that is not a hex colour or a known font', () => {
    expect(pageTheme('%theme bg=red fg=#fff;background:url(x) font=comic')).toBeNull()
    expect(pageTheme('%theme bg=#fff fg=url(http://x/a.png)')?.colors?.fg).toBe('#000000')
    expect(pageTheme('%themes bg=#000')).toBeNull()
    expect(pageTheme('# No theme\n%theme is mentioned here')).toBeNull()
  })

  it('needs a background for colours', () => {
    expect(pageTheme('%theme fg=#ff0000 font=sans')).toEqual({ font: 'sans' })
  })

  it('replaces text and accents that are hard to read', () => {
    const t = pageTheme('%theme bg=#ffffff fg=#eeeeee accent=#ffff00')!
    expect(t.colors).toEqual({ bg: '#ffffff', fg: '#000000', accent: '#000000' })
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21)
  })
})

describe('splitPage', () => {
  it('keeps lines whole and packs them into as few chunks as it can', () => {
    const line = 'x'.repeat(60)
    const s = splitPage([line, line, line, line].join('\n'), 148)
    expect(s.chunks).toEqual([`${line}\n${line}`, `${line}\n${line}`])
    expect(s.bytes).toBe(242) // line breaks inside a chunk count; those between chunks don't
    expect(s.longLines).toEqual([])
    expect(s.chunks.join('\n')).toBe([line, line, line, line].join('\n'))
  })

  it('breaks a line longer than a chunk at a space', () => {
    const words = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ')
    const s = splitPage(`# Hi\n${words}`, 50)
    expect(s.longLines).toEqual([2])
    expect(s.chunks.every((c) => new TextEncoder().encode(c).length <= 50)).toBe(true)
    expect(s.chunks.join(' ').replace(/\n/g, ' ')).toBe(`# Hi ${words}`)
  })

  it('counts bytes, not characters, and never cuts a character in two', () => {
    const s = splitPage('°'.repeat(30), 25)
    expect(s.chunks.map((c) => c.length)).toEqual([12, 12, 6])
    expect(s.bytes).toBe(60)
  })

  it('packs the room firmware page, hand-split into three chunks, into two', () => {
    const page = '%theme bg=#0f1f17 fg=#e6efe4 accent=#7ee2a8 font=mono\n# MeshCore Pages\nHello, world.\nThis page is 194 bytes in 3 packets.\n## Say hi\nLeave a note in Chat.\n=> meshcore.io MeshCore\n=> / Load it again'
    const s = splitPage(page)
    expect(s.chunks.length).toBe(2)
    expect(s.bytes).toBe(utf8(page) - 1)
  })
})

describe('theme editing', () => {
  it('reads the theme as written and writes the shortest line', () => {
    const { theme, body } = splitTheme('%theme bg=#ffffff fg=#EEE accent=#7ee2a8 font=Serif\n# Hi')
    expect(theme).toEqual({ bg: '#ffffff', fg: '#eeeeee', accent: '#7ee2a8', font: 'serif' })
    expect(body).toBe('# Hi')
    expect(themeLine(theme)).toBe('%theme bg=#fff fg=#eee accent=#7ee2a8 font=serif')
    expect(themeLine({})).toBe('')
    expect(themeLine({ font: 'mono' })).toBe('%theme font=mono')
  })
})

describe('web commands', () => {
  it('builds commands and reads web.get replies', () => {
    expect(webPutCommand(2, 3, '# Hi\nThere')).toBe('web.put 2/3\n# Hi\nThere')
    expect(parseWebGet('2/3\n# Hi\nThere')).toEqual({ index: 2, total: 3, path: '/', body: '# Hi\nThere' })
    expect(parseWebGet('Err - the page has 2 chunks')).toBeNull()
    expect(parseWebGet('Unknown command')).toBeNull()
  })

  it('fits a full chunk in one command', () => {
    expect(utf8(webPutCommand(3, 3, 'x'.repeat(CHUNK_BODY_MAX)))).toBe(160)
  })
})



describe('pages at other paths', () => {
  it('leaves the path out for the home page, as the first firmware expects', () => {
    expect(webGetCommand(2)).toBe('web.get 2')
    expect(webGetCommand(2, '/news')).toBe('web.get /news 2')
    expect(webPutCommand(1, 2, 'Hi', '/')).toBe('web.put 1/2\nHi')
    expect(webPutCommand(1, 2, 'Hi', '/news')).toBe('web.put /news 1/2\nHi')
    expect(webRemoveCommand('/')).toBe('web.reset')
    expect(webRemoveCommand('/news')).toBe('web.rm /news')
  })

  it('fits a full chunk of any page in one command and one packet', () => {
    for (const path of ['/', '/news', '/a-very-long-page-path-x']) {
      const max = chunkBodyMax(path)
      expect(utf8(webPutCommand(3, 3, 'x'.repeat(max), path))).toBeLessThanOrEqual(160)
      expect(utf8(`~3/3 ${path}\n${'x'.repeat(max)}`)).toBeLessThanOrEqual(155)
    }
    expect(chunkBodyMax('/')).toBe(148)
    expect(chunkBodyMax('/news')).toBe(142)
  })

  it('checks paths', () => {
    expect(validPagePath('/news')).toBe(true)
    expect(validPagePath('/')).toBe(true)
    expect(validPagePath('news')).toBe(false)
    expect(validPagePath('/two words')).toBe(false)
    expect(validPagePath('/' + 'x'.repeat(24))).toBe(false)
  })

  it('reads web.list', () => {
    expect(parseWebList('2/5 stored\n/news 2 120\n/map 1 80\n/ 3 194 built-in')).toEqual({
      stored: 2,
      max: 5,
      pages: [
        { path: '/news', chunks: 2, bytes: 120, builtIn: false },
        { path: '/map', chunks: 1, bytes: 80, builtIn: false },
        { path: '/', chunks: 3, bytes: 194, builtIn: true },
      ],
    })
    expect(parseWebList('Err - web commands: web.put, web.get, web.reset')).toBeNull()
  })

  it('reads a list a room sends in parts', () => {
    expect(parseWebList('128/128 stored\n/a 1 90\n/b 3 400\nmore 2')).toEqual({
      stored: 128,
      max: 128,
      pages: [
        { path: '/a', chunks: 1, bytes: 90, builtIn: false },
        { path: '/b', chunks: 3, bytes: 400, builtIn: false },
      ],
      more: 2,
    })
    expect(webListCommand(0)).toBe('web.list')
    expect(webListCommand(13)).toBe('web.list 13')
  })

  it('asks only whether a page changed, with a tag the room computes the same way', () => {
    // SHA-256("hello") starts 2cf24dba; the room hashes the chunks joined with \n, as the page arrives here.
    expect(pageTag('hello')).toBe('2cf24dba')
    expect(pageRequest('/t/snr')).toBe('GET /t/snr')
    expect(pageRequest('/t/snr', 'dce71520')).toBe('GET /t/snr dce71520')
    expect(requestedPath('GET /t/snr dce71520')).toBe('/t/snr')
    expect(requestedPath('GET /t/snr nothex!')).toBeNull()
    expect(parseUnchanged('~= /t/snr dce71520')).toEqual({ path: '/t/snr', tag: 'dce71520' })
    expect(parseUnchanged('~1/1 /t/snr\nx')).toBeNull()
    expect(isPageTraffic({ direction: 'in', text: '~= / ff9cca06' })).toBe(true)
    expect(isPageTraffic({ direction: 'out', text: 'GET / ff9cca06' })).toBe(true)
  })
})

const utf8 = (s: string) => new TextEncoder().encode(s).length
