import { describe, expect, it } from 'vitest'
import { AdvType } from './meshcore/constants'
import type { Contact } from './meshcore/types'
import { senderKeys } from './senders'

const ALICE = 'a1'.repeat(32)
const BOB = 'b0'.repeat(32)
const BOB_TOO = 'b0b1'.repeat(16) // another node advertising as Bob
const NAMELESS = 'c2'.repeat(32)

function contact(name: string): Contact {
  return { publicKey: new Uint8Array(32), type: AdvType.Chat, flags: 0, outPathLen: 0, outPath: new Uint8Array(64), name, lastAdvert: 0, lat: 0, lon: 0, lastMod: 0 }
}

const contacts = { [ALICE]: contact('Alice'), [BOB]: contact('Bob'), [BOB_TOO]: contact('Bob'), [NAMELESS]: contact('') }

describe('senderKeys', () => {
  it('finds a channel sender by the name it advertises', () => {
    expect(senderKeys({ senderName: 'Alice' }, contacts)).toEqual([ALICE])
  })

  it('returns every contact that shares the name', () => {
    expect(senderKeys({ senderName: 'Bob' }, contacts)).toEqual([BOB, BOB_TOO])
  })

  it('finds a room post author by key prefix, whatever its name', () => {
    expect(senderKeys({ senderKey: BOB_TOO.slice(0, 8), senderName: 'Bob' }, contacts)).toEqual([BOB_TOO])
    expect(senderKeys({ senderKey: ALICE.slice(0, 8).toUpperCase(), senderName: 'Someone else' }, contacts)).toEqual([ALICE])
  })

  it('finds nothing for unknown senders, or ones without a name', () => {
    expect(senderKeys({ senderName: 'Carol' }, contacts)).toEqual([])
    expect(senderKeys({ senderName: '' }, contacts)).toEqual([])
    expect(senderKeys({}, contacts)).toEqual([])
    expect(senderKeys({ senderKey: 'deadbeef', senderName: 'deadbeef' }, contacts)).toEqual([])
  })

  it('follows changes to the contact list', () => {
    expect(senderKeys({ senderName: 'Carol' }, { ...contacts, [NAMELESS]: contact('Carol') })).toEqual([NAMELESS])
  })
})
