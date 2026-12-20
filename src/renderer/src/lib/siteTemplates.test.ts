import { describe, expect, it } from 'vitest'
import { WIKI } from './siteTemplates'
import { chunkBodyMax, PAGE_MAX_CHUNKS, splitPage, validPagePath } from './webpage'

const links = (source: string) => [...source.matchAll(/^=>\s*(\/\S*)/gm)].map((m) => m[1])
/** A section's index: a list of links, where a page of text has one or two at its end. */
const isIndex = (source: string) => links(source).length > 2

describe('the wiki template', () => {
  const paths = WIKI.pages.map((p) => p.path)

  it('fills a T-Beam room: 128 pages, as many as its firmware keeps', () => {
    expect(WIKI.pages).toHaveLength(128)
    expect(new Set(paths).size).toBe(128)
    expect(paths[0]).toBe('/')
    for (const p of paths) expect(validPagePath(p), p).toBe(true)
  })

  it('fits every page in a room page, and every page that is not an index in one packet', () => {
    for (const { path, source } of WIKI.pages) {
      const split = splitPage(source, chunkBodyMax(path))
      expect(split.longLines, path).toEqual([])
      expect(split.chunks.length, path).toBeLessThanOrEqual(isIndex(source) ? PAGE_MAX_CHUNKS : 1)
    }
  })

  it('has no dead links, and every page can be reached from the home page', () => {
    for (const { path, source } of WIKI.pages) {
      for (const to of links(source)) expect(paths, `${path} links to ${to}`).toContain(to)
    }
    const seen = new Set(['/'])
    const queue = ['/']
    while (queue.length) {
      const at = queue.shift()
      const page = WIKI.pages.find((p) => p.path === at)!
      for (const to of links(page.source)) {
        if (seen.has(to)) continue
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
