import { describe, expect, it } from 'vitest'
import { AdvType } from './meshcore/constants'
import { hopNumbers, legLabel, linkQuality, matchHop, resolvePath, routeLegs, type RouteNode } from './routes'

const node = (key: string, name: string, lat: number | null, lon: number | null, type: number = AdvType.Repeater): RouteNode => ({
  key,
  name,
  type,
  lat,
  lon,
})

const self = node('self', 'Me', -36.85, 174.76, AdvType.Chat)
const ridge = node('3a1111', 'Ridge', -36.91, 174.69)
const summit = node('3a2222', 'Summit', -37.08, 175.15)
const harbour = node('7c1111', 'Harbour', -36.84, 174.81)
const hidden = node('9d1111', 'Hidden', null, null)
const alice = node('a1aaaa', 'Alice', -36.87, 174.78, AdvType.Chat)
const companionRepeat = node('5e1111', 'Phone', -36.8, 174.7, AdvType.Chat)
const nodes = [ridge, summit, harbour, hidden, alice, companionRepeat]

describe('matchHop', () => {
  it('prefers repeaters and falls back to other nodes', () => {
    expect(matchHop('3a', nodes).map((n) => n.name)).toEqual(['Ridge', 'Summit'])
    expect(matchHop('5E', nodes).map((n) => n.name)).toEqual(['Phone'])
    expect(matchHop('ff', nodes)).toEqual([])
  })
})

describe('resolvePath', () => {
  it('picks the ambiguous match that makes the shortest route', () => {
    const p = resolvePath('x', [{ node: alice }, { hash: '3a' }, { node: self }], nodes)
    expect(p.stops[1].node?.name).toBe('Ridge')
    expect(p.stops[1].matches).toBe(2)
  })

  it('keeps unplaced and unknown hops, and routes around them', () => {
    const p = resolvePath('x', [{ node: alice }, { hash: '9d' }, { hash: 'ff' }, { hash: '3a' }, { node: self }], nodes)
    expect(p.stops.map((s) => s.node?.name ?? null)).toEqual(['Alice', 'Hidden', null, 'Ridge', 'Me'])
    const legs = routeLegs(p)
    expect(legs.map((l) => `${l.from.name}>${l.to.name}`)).toEqual(['Alice>Ridge', 'Ridge>Me'])
    expect(legs[0]).toMatchObject({ skipped: true, uncertain: true })
  })

  it("never has a node relay its own packet, or relay one twice", () => {
    // Summit is nearest itself, but a sender doesn't relay what it sent.
    const p = resolvePath('x', [{ node: summit }, { hash: '3a' }, { hash: '7c' }, { node: self }], nodes)
    expect(p.stops.map((s) => s.node?.name)).toEqual(['Summit', 'Ridge', 'Harbour', 'Me'])
    expect(p.stops[1].matches).toBe(1)
    const twice = resolvePath('x', [{ node: alice }, { hash: '3a' }, { hash: '3a' }, { node: self }], nodes)
    expect(new Set(twice.stops.slice(1, 3).map((s) => s.node?.name))).toEqual(new Set(['Ridge', 'Summit']))
  })

  it('leaves a hop unplaced when every match is out of reach', () => {
    const far = node('f00000', 'Far Away', -41.29, 174.78) // about 500 km south
    const p = resolvePath('x', [{ node: alice }, { hash: 'f0' }, { node: self }], [...nodes, far])
    expect(p.stops[1]).toMatchObject({ node: null, matches: 1, outOfRange: true })
    expect(routeLegs(p)).toMatchObject([{ from: { name: 'Alice' }, to: { name: 'Me' }, skipped: true, uncertain: true }])
  })

  it('keeps a match within reach even with no placed stop before it', () => {
    const p = resolvePath('x', [{ node: null }, { hash: '3a' }, { node: self }], nodes)
    expect(p.stops[1].node?.name).toBe('Ridge')
    expect(p.stops[1].outOfRange).toBeUndefined()
  })

  it('drops a guessed sender that is out of reach, but not a certain one', () => {
    const farChat = node('b00000', 'Bob', -41.29, 174.78, AdvType.Chat)
    const guessed = resolvePath('x', [{ node: farChat, guess: true }, { hash: '7c' }, { node: self }], nodes)
    expect(guessed.stops[0]).toMatchObject({ node: { name: 'Bob', lat: null, lon: null }, outOfRange: true })
    expect(routeLegs(guessed).map((l) => `${l.from.name}>${l.to.name}`)).toEqual(['Harbour>Me'])
    const certain = resolvePath('x', [{ node: farChat }, { hash: '7c' }, { node: self }], nodes)
    expect(certain.stops[0].node?.lat).toBe(-41.29)
    expect(routeLegs(certain).map((l) => `${l.from.name}>${l.to.name}`)).toEqual(['Bob>Harbour', 'Harbour>Me'])
  })

  it('works with no placed ends', () => {
    const p = resolvePath('x', [{ node: null }, { hash: '7c' }], nodes)
    expect(p.stops[1].node?.name).toBe('Harbour')
    expect(routeLegs(p)).toEqual([])
  })
})

describe('routeLegs', () => {
  it('merges a link travelled both ways into one leg with both SNRs', () => {
    const p = resolvePath(
      'trace',
      [{ node: self }, { hash: '7c', snr: 6.5 }, { hash: '7c11', snr: 3 }, { hash: '7c', snr: 5 }, { node: self, snr: 8.25 }],
      nodes,
      { relayOnce: false },
    )
    const legs = routeLegs(p)
    // the turnaround repeats the same node, which draws no leg
    expect(legs).toHaveLength(1)
    expect(legs[0]).toMatchObject({ both: true, snr: 6.5, back: 8.25 })
    expect(legLabel(legs[0])).toBe('6.5 dB out, 8.3 dB back')
  })

  it('numbers each placed hop where it first appears', () => {
    const p = resolvePath('x', [{ node: self }, { hash: '3a' }, { hash: '7c' }, { hash: '3a' }, { node: self }], nodes, { relayOnce: false })
    expect([...hopNumbers(p)]).toEqual([
      ['3a1111', 1],
      ['7c1111', 2],
    ])
  })
})

describe('linkQuality', () => {
  it('rates SNR by its margin over the decode floor', () => {
    expect(linkQuality(2, -10)).toBe('strong')
    expect(linkQuality(-6, -10)).toBe('weak')
    expect(linkQuality(-4, -10)).toBe('fair')
  })
})
