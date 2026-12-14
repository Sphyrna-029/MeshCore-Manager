import { describe, expect, it } from 'vitest'
import type { StoredMessage, TrackPoint } from './db'
import type { Contact } from './meshcore/types'
import { OPEN_BUBBLES, bubblesAt, messageTime, placeAt, placeMessages, senderOf, type MapMessage, type PlaceContext } from './chatMap'

const ALICE = 'a1'.repeat(32)
const BOB = 'b0'.repeat(32)
const BOB2 = 'b2'.repeat(32)
const ROOM = '52'.repeat(32)

const node = (name: string, lat = 0, lon = 0): Contact => ({
  publicKey: new Uint8Array(32),
  type: 1,
  flags: 0,
  outPathLen: 0,
  outPath: new Uint8Array(64),
  name,
  lastAdvert: 0,
  lat,
  lon,
  lastMod: 0,
})

const msg = (patch: Partial<StoredMessage>): StoredMessage => ({
  id: 1,
  deviceKey: 'd',
  convKey: 'ch:00',
  direction: 'in',
  text: 'hello',
  senderTimestamp: 1_000_000,
  receivedAt: 1_000_000_000,
  dedupe: 'x',
  ...patch,
})

const point = (at: number, until: number, lat: number, lon: number): TrackPoint => ({ key: ALICE, at, until, lat, lon, source: 'telemetry' })

const ctx = (patch: Partial<PlaceContext> = {}): PlaceContext => ({
  nodes: { [ALICE]: node('Alice', -36.87, 174.77), [BOB]: node('Bob') },
  self: { lat: -36.85, lon: 174.76 },
  tracks: {},
  ...patch,
})

describe('when a message was written', () => {
  it('trusts the sender’s clock for a message collected late', () => {
    expect(messageTime({ senderTimestamp: 1_000_000, receivedAt: 1_000_000_000 + 3_600_000 })).toBe(1_000_000_000)
  })

  it('never puts a message after its arrival', () => {
    expect(messageTime({ senderTimestamp: 1_000_060, receivedAt: 1_000_000_000 })).toBe(1_000_000_000)
  })

  it('falls back to the arrival time when the sender’s clock is far off', () => {
    expect(messageTime({ senderTimestamp: 1_000_000 + 3600, receivedAt: 1_000_000_000 })).toBe(1_000_000_000)
    expect(messageTime({ senderTimestamp: 1_000_000 - 30 * 86_400, receivedAt: 1_000_000_000 })).toBe(1_000_000_000)
  })
})

describe('who sent a message', () => {
  it('matches a channel sender to the one node with that name', () => {
    expect(senderOf(msg({ senderName: 'Alice' }), 'ch:00', ctx().nodes)).toEqual({ who: ALICE })
  })

  it('does not guess when several nodes share a name, or none has it', () => {
    const nodes = { ...ctx().nodes, [BOB2]: node('Bob') }
    expect(senderOf(msg({ senderName: 'Bob' }), 'ch:00', nodes)).toEqual({ problem: '2 nodes use this name' })
    expect(senderOf(msg({ senderName: 'Carol' }), 'ch:00', nodes)).toEqual({ problem: 'No known node uses this name' })
  })

  it('takes a direct message’s sender from the conversation, and a room post’s from its author prefix', () => {
    expect(senderOf(msg({ senderKey: ALICE }), `c:${ALICE}`, ctx().nodes)).toEqual({ who: ALICE })
    expect(senderOf(msg({ senderKey: BOB.slice(0, 8) }), `c:${ROOM}`, ctx().nodes)).toEqual({ who: BOB })
  })

  it('puts your own messages at your radio', () => {
    expect(senderOf(msg({ direction: 'out' }), 'ch:00', ctx().nodes)).toEqual({ who: 'self' })
  })
})

describe('where the sender was', () => {
  const trail = [point(1000, 2000, -36.9, 174.7), point(5000, 9000, -36.8, 174.8)]

  it('uses the trail position at the time of the message', () => {
    expect(placeAt(ALICE, 1500, ctx({ tracks: { [ALICE]: trail } }))).toEqual({ lat: -36.9, lon: 174.7, source: 'track', fixAge: 0 })
    expect(placeAt(ALICE, 6000, ctx({ tracks: { [ALICE]: trail } }))).toEqual({ lat: -36.8, lon: 174.8, source: 'track', fixAge: 0 })
  })

  it('says how old the last trail position was', () => {
    expect(placeAt(ALICE, 4000, ctx({ tracks: { [ALICE]: trail } }))).toMatchObject({ lat: -36.9, fixAge: 2000 })
  })

  it('uses the advertised location before tracking started, or without a trail', () => {
    expect(placeAt(ALICE, 500, ctx({ tracks: { [ALICE]: trail } }))).toEqual({ lat: -36.87, lon: 174.77, source: 'advert' })
    expect(placeAt(ALICE, 500, ctx())).toEqual({ lat: -36.87, lon: 174.77, source: 'advert' })
  })

  it('says why a sender has no place', () => {
    expect(placeAt(BOB, 500, ctx())).toEqual({ problem: 'Has not shared a location' })
    expect(placeAt('self', 500, ctx({ self: null }))).toEqual({ problem: 'Your radio has no location set' })
  })

  it('places a whole conversation', () => {
    const list = placeMessages([msg({ id: 1, senderName: 'Alice' }), msg({ id: 2, senderName: 'Bob' })], 'ch:00', ctx())
    expect(list.map((m) => [m.id, m.who, m.place?.source, m.problem])).toEqual([
      [1, ALICE, 'advert', undefined],
      [2, BOB, undefined, 'Has not shared a location'],
    ])
  })
})

describe('bubbles on the map', () => {
  const placed = (id: number, who: string | null): MapMessage => ({
    id,
    at: id,
    out: false,
    who,
    senderName: who ?? '',
    text: '',
    place: who ? { lat: 0, lon: 0, source: 'advert' } : null,
  })

  it('shows each sender’s latest message up to the cursor', () => {
    const list = [placed(1, 'a'), placed(2, 'b'), placed(3, 'a'), placed(4, null), placed(5, 'b')]
    expect(bubblesAt(list, 3, true).map((b) => b.message.id)).toEqual([2, 3])
    expect(bubblesAt(list, 4, false).map((b) => b.message.id)).toEqual([3, 5])
  })

  it('opens the newest few and the one at the cursor, and marks only that one', () => {
    const list = Array.from({ length: OPEN_BUBBLES + 3 }, (_, i) => placed(i, `n${i}`))
    const bubbles = bubblesAt(list, list.length - 1, false)
    expect(bubbles.filter((b) => b.open).map((b) => b.message.id)).toEqual(list.slice(-OPEN_BUBBLES).map((m) => m.id))
    expect(bubbles.some((b) => b.selected)).toBe(false)
    const early = bubblesAt([...list, placed(99, 'n0')], 0, true)
    expect(early).toEqual([expect.objectContaining({ open: true, selected: true })])
  })
})
