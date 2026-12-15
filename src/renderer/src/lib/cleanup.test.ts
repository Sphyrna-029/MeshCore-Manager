import { describe, expect, it } from 'vitest'
import { AdvType, ContactFlag, OUT_PATH_UNKNOWN } from './meshcore/constants'
import type { Contact } from './meshcore/types'
import { cleanupCandidates, HOUR_MS, lastHeardAt, type CleanupRules } from './cleanup'

const NOW = Date.UTC(2026, 11, 13)
const DAY = 86_400_000
const ALL_TYPES = [AdvType.Chat, AdvType.Repeater, AdvType.Room, AdvType.Sensor]

function contact(name: string, type: number, daysAgo: number | null, hops: number | null = 1, flags = 0): Contact {
  return {
    publicKey: new Uint8Array(32),
    type,
    flags,
    outPathLen: hops === null ? OUT_PATH_UNKNOWN : hops,
    outPath: new Uint8Array(64),
    name,
    lastAdvert: daysAgo === null ? 0 : (NOW - daysAgo * DAY) / 1000,
    lat: 0,
    lon: 0,
    lastMod: 0,
  }
}

const contacts: Record<string, Contact> = {
  recent: contact('Recent', AdvType.Chat, 2),
  old: contact('Old', AdvType.Chat, 45),
  ancient: contact('Ancient', AdvType.Repeater, 400, 3),
  never: contact('Never', AdvType.Sensor, null, null),
  favourite: contact('Favourite', AdvType.Chat, 90, 1, ContactFlag.Favourite),
  friend: contact('Friend', AdvType.Chat, 60),
  noted: contact('Noted', AdvType.Room, 60),
}
const rules: CleanupRules = { notHeardMs: 30 * DAY, types: ALL_TYPES, distance: 'any', keepMessaged: true, keepNoted: true }
const keep = { messaged: new Set(['friend']), noted: new Set(['noted']) }
const names = (r: CleanupRules, heard: Record<string, number> = {}) =>
  cleanupCandidates(contacts, heard, r, keep, NOW).map((c) => c.contact.name)

describe('contact cleanup', () => {
  it('picks contacts not heard for the chosen time, oldest first, never favorites', () => {
    expect(names(rules)).toEqual(['Never', 'Ancient', 'Old'])
  })

  it('keeps contacts this app heard recently, even if their advert time is old', () => {
    expect(names(rules, { old: NOW - DAY })).toEqual(['Never', 'Ancient'])
  })

  it('treats an advert time in the future as now', () => {
    expect(lastHeardAt(contact('Fast clock', AdvType.Chat, -10), undefined, NOW)).toBe(NOW)
  })

  it('only keeps messaged and noted contacts when asked', () => {
    expect(names({ ...rules, keepMessaged: false, keepNoted: false })).toEqual(['Never', 'Ancient', 'Friend', 'Noted', 'Old'])
  })

  it('filters by type and distance', () => {
    expect(names({ ...rules, types: [AdvType.Repeater] })).toEqual(['Ancient'])
    expect(names({ ...rules, distance: '3' })).toEqual(['Ancient'])
    expect(names({ ...rules, distance: 'flood' })).toEqual(['Never'])
  })

  it('ignores when contacts were heard if no time is chosen', () => {
    expect(names({ ...rules, notHeardMs: null })).toEqual(['Never', 'Ancient', 'Old', 'Recent'])
  })

  it('works to the hour', () => {
    const heard = { recent: NOW - 5 * HOUR_MS }
    expect(names({ ...rules, notHeardMs: 6 * HOUR_MS }, heard)).toEqual(['Never', 'Ancient', 'Old'])
    expect(names({ ...rules, notHeardMs: 4 * HOUR_MS }, heard)).toEqual(['Never', 'Ancient', 'Old', 'Recent'])
  })
})
