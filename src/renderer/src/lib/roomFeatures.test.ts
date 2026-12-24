import { describe, expect, it } from 'vitest'
import { parseRoomFeatures, roomViews } from './roomFeatures'

describe('room features', () => {
  it('reads what the room has on', () => {
    expect(parseRoomFeatures(Uint8Array.of(1, 0x0f))).toEqual({ chat: true, pages: true, forum: true, mail: true })
    expect(parseRoomFeatures(Uint8Array.of(1, 0x06))).toEqual({ chat: false, pages: true, forum: true, mail: false })
    expect(parseRoomFeatures(Uint8Array.of(1))).toBeNull()
    expect(parseRoomFeatures(Uint8Array.of(0, 0x0f))).toBeNull()
  })

  it('offers the views a room has on', () => {
    const all = { chat: true, pages: true, forum: true, mail: true }
    const o = { isAdmin: false, hasPages: true, hasMail: false }
    expect(roomViews(all, o)).toEqual(['page', 'chat', 'mail'])
    expect(roomViews({ ...all, chat: false, mail: false }, o)).toEqual(['page'])
    // The forum alone keeps the page view, where it is.
    expect(roomViews({ ...all, pages: false }, o)).toEqual(['page', 'chat', 'mail'])
    expect(roomViews({ ...all, pages: false, forum: false }, o)).toEqual(['chat', 'mail'])
    // An admin keeps the page view, to set pages up and to reach the settings.
    expect(roomViews({ ...all, pages: false, forum: false }, { ...o, isAdmin: true })).toEqual(['page', 'chat', 'mail'])
    // Mail off: still there for mail we have.
    expect(roomViews({ ...all, mail: false }, { ...o, hasMail: true })).toEqual(['page', 'chat', 'mail'])
    expect(roomViews({ chat: false, pages: false, forum: false, mail: false }, o)).toEqual([])
  })

  it('goes on as before for a room that never said', () => {
    expect(roomViews(undefined, { isAdmin: false, hasPages: false, hasMail: false })).toEqual(['page', 'chat'])
    expect(roomViews(undefined, { isAdmin: false, hasPages: true, hasMail: false })).toEqual(['page', 'chat', 'mail'])
  })
})
