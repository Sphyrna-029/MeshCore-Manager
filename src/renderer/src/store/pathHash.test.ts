import { beforeEach, describe, expect, it } from 'vitest'
import { notePathHash, usePathHash } from './pathHash'

describe('path hash sizes seen', () => {
  beforeEach(() => usePathHash.setState({ nodes: {} }))

  it('keeps the newest sighting', () => {
    notePathHash('aa', 1, 'advert', 1_000_000)
    notePathHash('aa', 2, 'message', 2_000_000)
    expect(usePathHash.getState().nodes.aa).toEqual({ size: 2, at: 2_000_000, from: 'message' })
  })

  it('never lets an older sighting replace a newer one', () => {
    notePathHash('aa', 2, 'advert', 2_000_000)
    notePathHash('aa', 1, 'advert', 1_000_000)
    notePathHash('aa', 1, 'advert', 0)
    expect(usePathHash.getState().nodes.aa.size).toBe(2)
  })

  it('ignores sizes the firmware can’t send', () => {
    notePathHash('aa', 4, 'advert')
    notePathHash('aa', 0, 'advert')
    expect(usePathHash.getState().nodes.aa).toBeUndefined()
  })
})
