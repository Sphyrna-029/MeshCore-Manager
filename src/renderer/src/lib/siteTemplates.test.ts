import { describe, expect, it } from 'vitest'
import { WIKI } from './siteTemplates'
import { chunkBodyMax, FORUM_PATH, isForumPath, PAGE_MAX_CHUNKS, parsePage, splitPage, textBytes, validPagePath, type PageNode } from './webpage'

/** The tags in a page, each once. */
function tags(nodes: PageNode[], out = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (typeof n === 'string') continue
    out.add(n.tag)
    tags(n.children, out)
  }
  return out
}
/** The room pages a page links to, from link lines and links inside a line. */
function links(source: string): string[] {
  const out: string[] = []
  const walk = (nodes: PageNode[]) => {
    for (const n of nodes) {
      if (typeof n === 'string') continue
      if (n.tag === 'a' && n.href?.startsWith('/')) out.push(n.href)
      walk(n.children)
    }
  }
  walk(parsePage(source))
  return out
}

describe('the wiki template', () => {
  const paths = WIKI.pages.map((p) => p.path)
  const split = (p: (typeof WIKI.pages)[number]) => splitPage(p.source, chunkBodyMax(p.path))

  it('fills a room: 32 pages, as many as its firmware keeps, none of them in the forum', () => {
    expect(WIKI.pages).toHaveLength(32)
    expect(new Set(paths).size).toBe(32)
    expect(paths[0]).toBe('/')
    for (const p of paths) expect(validPagePath(p), p).toBe(true)
    for (const p of paths) expect(isForumPath(p), p).toBe(false)
  })

  it('fits every page in a room page, with no line broken in two', () => {
    for (const page of WIKI.pages) {
      expect(split(page).longLines, page.path).toEqual([])
      expect(split(page).chunks.length, page.path).toBeLessThanOrEqual(PAGE_MAX_CHUNKS)
    }
  })

  it('fills every page, to show how much a page holds: three packets, each close to full', () => {
    for (const page of WIKI.pages) {
      const max = chunkBodyMax(page.path)
      expect(split(page).chunks.length, page.path).toBe(PAGE_MAX_CHUNKS)
      expect(PAGE_MAX_CHUNKS * max - textBytes(page.source), page.path).toBeLessThanOrEqual(16)
    }
  })

  it('uses the markdown pages take', () => {
    const used = new Set<string>()
    for (const p of WIKI.pages) for (const t of tags(parsePage(p.source))) used.add(t)
    for (const t of ['table', 'th', 'ol', 'ul', 'b', 'code', 'pre', 'a']) expect(used, t).toContain(t)
    // Links inside a line, not only link lines.
    expect(WIKI.pages.some((p) => /\[[^\]]+\]\(\//.test(p.source))).toBe(true)
  })

  it('has no dead links, and every page can be reached from the home page', () => {
    for (const { path, source } of WIKI.pages) {
      // The forum's pages come from the room, not the wiki.
      for (const to of links(source)) if (!isForumPath(to)) expect(paths, `${path} links to ${to}`).toContain(to)
    }
    expect(links(WIKI.pages[0].source)).toContain(FORUM_PATH)
    const seen = new Set(['/'])
    const queue = ['/']
    while (queue.length) {
      const at = queue.shift()
      const page = WIKI.pages.find((p) => p.path === at)!
      for (const to of links(page.source)) {
        if (seen.has(to) || isForumPath(to)) continue
        seen.add(to)
        queue.push(to)
      }
    }
    expect([...seen].sort()).toEqual([...paths].sort())
  })

  it('links every page but the home page to somewhere, and spends no bytes on themes or trailing spaces', () => {
    for (const { path, source } of WIKI.pages) {
      if (path !== '/') expect(links(source).length, path).toBeGreaterThan(0)
      expect(source, path).not.toMatch(/^%theme/m)
      expect(source, path).not.toMatch(/[ \t]$/m)
      expect(source.startsWith('<'), path).toBe(false)
    }
  })
})
