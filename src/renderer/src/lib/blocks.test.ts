import { describe, expect, it } from 'vitest'
import { AdvType } from './meshcore/constants'
import type { Contact } from './meshcore/types'
import { blockedNames, blockId, entryForAuthor, entryForSender, findBlockedKey, sameNode, type BlockedNode } from './blocks'

const ALICE = 'a1'.repeat(32)
const BOB = 'b0'.repeat(32)
const BOB_TOO = 'b0b1'.repeat(16) // another node advertising as Bob

function contact(name: string, type: number = AdvType.Chat): Contact {
  return { publicKey: new Uint8Array(32), type, flags: 0, outPathLen: 0, outPath: new Uint8Array(64), name, lastAdvert: 0, lat: 0, lon: 0, lastMod: 0 }
}

describe('sameNode', () => {
  it('matches a whole key with its prefixes, either way round', () => {
    expect(sameNode(ALICE, ALICE.slice(0, 12))).toBe(true)
    expect(sameNode(ALICE.slice(0, 8), ALICE)).toBe(true)
    expect(sameNode(ALICE, BOB)).toBe(false)
  })

  it('ignores prefixes under 4 bytes, which too many nodes share', () => {
    expect(sameNode(ALICE, ALICE.slice(0, 6))).toBe(false)
  })
})

describe('findBlockedKey', () => {
  const list: BlockedNode[] = [
    { key: ALICE, name: 'Alice', at: 1 },
    { name: 'Spammer', at: 2 },
  ]

  it('finds a block from the key prefix a direct message or room post carries', () => {
    expect(findBlockedKey(list, ALICE.slice(0, 12))?.name).toBe('Alice') // direct messages: 6 bytes
    expect(findBlockedKey(list, ALICE.slice(0, 8).toUpperCase())?.name).toBe('Alice') // room posts: 4 bytes
    expect(findBlockedKey(list, BOB.slice(0, 12))).toBeUndefined()
  })

  it('matches a block made from a room post prefix against the whole key', () => {
    expect(findBlockedKey([{ key: BOB.slice(0, 8), name: 'b0b0b0b0', at: 1 }], BOB)).toBeDefined()
  })
})

describe('blockedNames', () => {
  it("includes each entry's name and the name a blocked contact advertises now", () => {
    const list: BlockedNode[] = [
      { key: ALICE, name: 'Alice', at: 1 },
      { name: 'Spammer', at: 2 },
    ]
    const names = blockedNames(list, { [ALICE]: contact('Alice 2'), [BOB]: contact('Bob') })
    expect([...names].sort()).toEqual(['Alice', 'Alice 2', 'Spammer'])
  })
})

describe('entryForSender', () => {
  it('links a channel name to the one contact that advertises it', () => {
    expect(entryForSender('Alice', { [ALICE]: contact('Alice'), [BOB]: contact('Bob') })).toEqual({ key: ALICE, name: 'Alice', type: AdvType.Chat })
  })

  it('blocks by name alone when no contact, or more than one, uses it', () => {
    expect(entryForSender('Carol', { [ALICE]: contact('Alice') })).toEqual({ name: 'Carol' })
    expect(entryForSender('Bob', { [BOB]: contact('Bob'), [BOB_TOO]: contact('Bob') })).toEqual({ name: 'Bob' })
  })
})

describe('entryForAuthor', () => {
  it('uses the contact a room author prefix belongs to', () => {
    expect(entryForAuthor(BOB.slice(0, 8), 'Bob', { [BOB]: contact('Bob') })).toEqual({ key: BOB, name: 'Bob', type: AdvType.Chat })
  })

  it('keeps the prefix when the author is not a contact', () => {
    const entry = entryForAuthor('C0FFEE00', 'c0ffee00', {})
    expect(entry).toEqual({ key: 'c0ffee00', name: 'c0ffee00' })
    expect(blockId(entry)).toBe('c0ffee00')
  })
})
