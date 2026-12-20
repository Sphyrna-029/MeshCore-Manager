import { describe, expect, it } from 'vitest'
import { PAGE_TEMPLATES } from './pageTemplates'
import { PAGE_MAX_CHUNKS, pageTheme, splitPage } from './webpage'

describe('page templates', () => {
  it.each(PAGE_TEMPLATES.map((t) => [t.name, t] as const))('%s fits in a room page and reads well', (_, t) => {
    const split = splitPage(t.source)
    expect(split.chunks.length).toBeLessThanOrEqual(PAGE_MAX_CHUNKS)
    expect(split.longLines).toEqual([])
    const theme = pageTheme(t.source)
    if (theme?.colors) expect(theme.colors.fg).toBe(/fg=(#\w+)/.exec(t.source)![1].replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3'))
  })

  it('channel index is three packets', () => {
    const split = splitPage(PAGE_TEMPLATES[0].source)
    expect(split.chunks.length).toBe(3)
    expect(split.bytes).toBe(398)
  })
})
