import { describe, expect, it } from 'vitest'
import { clashIndex, findClashes, otherNames, type PrefixNode } from './prefixes'

const node = (key: string, name: string, known = true): PrefixNode => ({ key, name, known })
const ridge = node('3a11aa', 'Ridge')
const summit = node('3a22bb', 'Summit')
const harbour = node('7c11cc', 'Harbour')

describe('prefix clashes', () => {
  it('finds repeaters that share the first byte, and the size that separates them', () => {
    const [clash, ...rest] = findClashes([ridge, harbour, summit], 1)
    expect(rest).toEqual([])
    expect(clash.prefix).toBe('3a')
    expect(clash.nodes.map((n) => n.name)).toEqual(['Ridge', 'Summit'])
    expect(clash.resolvedAt).toBe(2)
  })

  it('finds none when the hash size already tells them apart', () => {
    expect(findClashes([ridge, harbour, summit], 2)).toEqual([])
  })

  it('reports no fix when even 3 bytes are shared', () => {
    const twin = node('3a11aadd', 'Twin')
    expect(findClashes([ridge, twin], 1)[0].resolvedAt).toBeNull()
  })

  it('lists contacts before repeaters only heard, and the largest groups first', () => {
    const heard = node('3a33cc', 'Unknown', false)
    const lake = node('9d01', 'Lake')
    const hill = node('9d02', 'Hill')
    const clashes = findClashes([heard, lake, ridge, hill, summit], 1)
    expect(clashes.map((c) => c.prefix)).toEqual(['3a', '9d'])
    expect(clashes[0].nodes.map((n) => n.name)).toEqual(['Ridge', 'Summit', 'Unknown'])
    expect(clashIndex(clashes).get('9d02')?.prefix).toBe('9d')
  })

  it('names the others in a clash', () => {
    const [clash] = findClashes([ridge, summit, node('3a33', 'Hill'), node('3a44', 'Lake')], 1)
    expect(otherNames(clash, ridge.key)).toBe('Hill and 2 others')
    const [pair] = findClashes([ridge, summit], 1)
    expect(otherNames(pair, ridge.key)).toBe('Summit')
  })
})
