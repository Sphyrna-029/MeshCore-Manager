import { describe, expect, it } from 'vitest'
import {
  changedSettings,
  DEFAULT_PAGE_LIMITS,
  knownPageLimits,
  notePageLimits,
  parseRoomSettings,
  parseUserList,
  roomSetCommand,
  settingProblem,
  userListCommand,
  userRemoveCommand,
  userSetCommand,
} from './roomSettings'
import { chunkBodyMax, splitPage } from './webpage'

// Replies as the room server firmware sends them (and the mock radio, which copies it).
const CFG = 'pages=anyone forum=members chat=members chunks=3 size=155 tries=3 gap=300 rate=5 max_chunks=6 stored=32/32 flash=61/110'

describe('room settings', () => {
  it('reads web.cfg', () => {
    expect(parseRoomSettings(CFG)).toEqual({
      pages: 'anyone',
      forum: 'members',
      chat: 'members',
      chunks: 3,
      size: 155,
      tries: 3,
      gap: 300,
      rate: 5,
      maxChunks: 6,
      stored: 32,
      maxPages: 32,
      flash: { used: 61, total: 110 },
    })
  })

  it('reads web.cfg from a board that has no flash figure', () => {
    expect(parseRoomSettings(CFG.replace(' flash=', ' mail=3 flash='))?.mail).toBe(3)
    expect(parseRoomSettings(CFG)?.mail).toBeUndefined()
    const s = parseRoomSettings(CFG.replace(' flash=61/110', ''))
    expect(s?.flash).toBeUndefined()
    expect(s?.chunks).toBe(3)
  })

  it('is null for firmware without settings, and for anything else', () => {
    expect(parseRoomSettings('Err - web commands: web.put, web.get, web.list, web.rm, web.reset')).toBeNull()
    expect(parseRoomSettings('Unknown command')).toBeNull()
    expect(parseRoomSettings(CFG.replace('pages=anyone', 'pages=everyone'))).toBeNull()
    expect(parseRoomSettings(CFG.replace('chunks=3', 'chunks=x'))).toBeNull()
  })

  it('sends only what changed, in one web.set', () => {
    const before = parseRoomSettings(CFG)!
    const after = { ...before, pages: 'members' as const, chunks: 5, gap: 1200 }
    const change = changedSettings(before, after)
    expect(change).toEqual({ pages: 'members', chunks: 5, gap: 1200 })
    expect(roomSetCommand(change)).toBe('web.set pages=members chunks=5 gap=1200')
    expect(changedSettings(before, { ...before })).toEqual({})
  })

  it('reads and sets features turned off, and the mail switch', () => {
    const cfg = 'pages=off forum=anyone chat=off mailbox=off chunks=3 size=155 tries=3 gap=300 rate=5 max_chunks=6 stored=2/32 mail=0'
    const s = parseRoomSettings(cfg)!
    expect(s).toMatchObject({ pages: 'off', forum: 'anyone', chat: 'off', mailbox: 'off', mail: 0 })
    // Firmware from before the switches says nothing of mail, and sends no mailbox= back.
    expect(parseRoomSettings(CFG)?.mailbox).toBeUndefined()
    const before = parseRoomSettings(CFG)!
    expect(roomSetCommand(changedSettings(before, { ...before, chat: 'off' }))).toBe('web.set chat=off')
    expect(roomSetCommand(changedSettings(s, { ...s, pages: 'members', mailbox: 'on' }))).toBe('web.set pages=members mailbox=on')
  })

  it('checks values against what the room takes', () => {
    expect(settingProblem('chunks', 6, 6)).toBeNull()
    expect(settingProblem('chunks', 7, 6)).toBe('1 to 6')
    expect(settingProblem('size', 79, 6)).toBe('80 to 155')
    expect(settingProblem('rate', 0, 6)).toBeNull()
    expect(settingProblem('rate', 2.5, 6)).toBe('0 to 60')
    expect(settingProblem('rate', NaN, 6)).toBe('0 to 60')
    expect(settingProblem('gap', 5000, 6)).toBeNull()
  })

  it('remembers page limits per room', () => {
    expect(knownPageLimits('aa')).toBeUndefined()
    notePageLimits('aa', parseRoomSettings(CFG.replace('chunks=3', 'chunks=2').replace('size=155', 'size=100'))!)
    expect(knownPageLimits('aa')).toEqual({ chunks: 2, size: 100 })
    expect(DEFAULT_PAGE_LIMITS).toEqual({ chunks: 3, size: 155 })
  })
})

describe('room users', () => {
  it('reads user.list: role letters, on the list or not, minutes since seen', () => {
    const list = parseUserList('6/32\nA1a2b3c4d 0\nMa1b2c3d4 12\nRb0b0b0b0 -\nBbad0beef -\nmc0ffee11 26\ngd00d5eed 3')
    expect(list).toEqual({
      count: 6,
      max: 32,
      users: [
        { key: '1a2b3c4d', role: 'admin', listed: true, seenMinutes: 0 },
        { key: 'a1b2c3d4', role: 'member', listed: true, seenMinutes: 12 },
        { key: 'b0b0b0b0', role: 'read', listed: true, seenMinutes: null },
        { key: 'bad0beef', role: 'blocked', listed: true, seenMinutes: null },
        { key: 'c0ffee11', role: 'member', listed: false, seenMinutes: 26 },
        { key: 'd00d5eed', role: 'guest', listed: false, seenMinutes: 3 },
      ],
    })
  })

  it('reads a list sent in parts', () => {
    const first = parseUserList('20/32\nA1a2b3c4d -\nmore 9')
    expect(first?.more).toBe(9)
    expect(userListCommand(first!.more)).toBe('user.list 9')
    expect(userListCommand()).toBe('user.list')
    expect(parseUserList('0/32')).toEqual({ count: 0, max: 32, users: [] })
  })

  it('is null for anything else', () => {
    expect(parseUserList('Unknown command')).toBeNull()
    expect(parseUserList('Err - user commands: user.list, user.set, user.rm')).toBeNull()
  })

  it('builds user commands with lower-case keys', () => {
    expect(userSetCommand('blocked', 'BAD0BEEF')).toBe('user.set blocked bad0beef')
    expect(userSetCommand('member', 'ab'.repeat(32))).toBe(`user.set member ${'ab'.repeat(32)}`)
    expect(userRemoveCommand('C0FFEE11')).toBe('user.rm c0ffee11')
  })
})

describe('page size settings', () => {
  it('splits a page into packets of the room’s size', () => {
    expect(chunkBodyMax('/')).toBe(148)
    expect(chunkBodyMax('/news')).toBe(142)
    // Smaller packets: the header line takes the same room in each.
    expect(chunkBodyMax('/', 100)).toBe(93)
    expect(chunkBodyMax('/news', 100)).toBe(89)
    expect(chunkBodyMax('/news', 80)).toBe(69)
    const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a page that goes on for a while.`).join('\n')
    const full = splitPage(text, chunkBodyMax('/', 155)).chunks
    const small = splitPage(text, chunkBodyMax('/', 80)).chunks
    expect(full.length).toBe(4)
    expect(small.length).toBe(12) // one line a packet: two take 91 bytes
    expect(Math.max(...small.map((c) => new TextEncoder().encode(c).length))).toBeLessThanOrEqual(73)
  })
})
