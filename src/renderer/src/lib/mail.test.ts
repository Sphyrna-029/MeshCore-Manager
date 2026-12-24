import { describe, expect, it } from 'vitest'
import { collectMail, isMailTraffic, mailRequest, mailThreads, mailTimeLeft, MAIL_MAX_AGE_SECS, parseMailAnswer, parseMailDelivery, parseMailReceipt, parseMailRequest, timeLeftText, unreadMail, inFolder, isUnread, type MailBox, type MailItem } from './mail'
import { isPageTraffic, parsePostReply, postedPath } from './webpage'

const ROOM = 'cc'.repeat(32)
const BOB = 'bb'.repeat(8)
const ALICE = 'aa'.repeat(8)
type M = { direction: 'in' | 'out'; text: string; senderKey?: string; senderTimestamp: number; receivedAt: number; status?: string }
const out = (text: string, ts: number, status = 'delivered'): M => ({ direction: 'out', text, senderTimestamp: ts, receivedAt: ts * 1000, status })
const room = (text: string, ts: number, got = ts * 1000): M => ({ direction: 'in', text, senderKey: ROOM, senderTimestamp: ts, receivedAt: got })

describe('mail messages', () => {
  it('leaves a message on one line, for the first 16 hex digits of a key', () => {
    expect(mailRequest('BB'.repeat(32), ' see you\n at  the hill ')).toBe(`POST /m ${BOB} see you at the hill`)
    expect(parseMailRequest(`POST /m ${BOB} hi`)).toEqual({ to: BOB, text: 'hi' })
    expect(parseMailRequest('POST /b/1 hi')).toBeNull()
  })
  it("reads the room's answers, deliveries and receipts", () => {
    expect(parseMailAnswer(`~m+ ${BOB} 000003e8`)).toEqual({ kind: 'taken', to: BOB, time: 1000 })
    expect(parseMailAnswer(`~m! ${BOB} that's your own key`)).toEqual({ kind: 'refused', to: BOB, why: "that's your own key" })
    expect(parseMailAnswer('~m! - use POST /m <key> <text>')).toEqual({ kind: 'refused', to: null, why: 'use POST /m <key> <text>' })
    expect(parseMailAnswer('~! /m post to /b for a new topic, or to /b/<id> to reply')).toEqual({ kind: 'refused', to: null, why: 'NO_MAILBOX' })
    expect(parseMailDelivery(`~m ${ALICE} Coming Sunday?`)).toEqual({ from: ALICE, text: 'Coming Sunday?' })
    expect(parseMailReceipt(`~m> ${BOB} 000003e8`)).toEqual({ to: BOB, time: 1000 })
  })
  it('keeps mail out of the chat and the forum, and trusts only the room for it', () => {
    expect(isMailTraffic(out(mailRequest(BOB, 'hi'), 1), ROOM)).toBe(true)
    expect(isMailTraffic(room(`~m ${ALICE} hi`, 1), ROOM)).toBe(true)
    // Chat from someone else that looks like mail: a forwarded post carries its author's key prefix.
    expect(isMailTraffic({ ...room(`~m ${ALICE} hi`, 1), senderKey: ALICE.slice(0, 8) }, ROOM)).toBe(false)
    expect(isPageTraffic(out(mailRequest(BOB, 'hi'), 1))).toBe(false)
    expect(postedPath(mailRequest(BOB, 'hi'))).toBeNull()
    expect(parsePostReply('~! /m post to /b for a new topic')).toBeNull()
    expect(parsePostReply('~! /b/1 too long')).not.toBeNull()
  })
})

describe('collectMail', () => {
  it('follows a message from sending to delivered', () => {
    const now = 5000
    const sending = collectMail([out(mailRequest(BOB, 'hi'), 1000, 'sending')], ROOM, now)
    expect(sending).toMatchObject([{ kind: 'out', to: BOB, text: 'hi', status: { kind: 'sending' } }])
    const heard = collectMail([out(mailRequest(BOB, 'hi'), 1000)], ROOM, now)
    expect(heard[0]).toMatchObject({ status: { kind: 'unknown' } })
    const taken = [out(mailRequest(BOB, 'hi'), 1000), room(`~m+ ${BOB} 000003e9`, 1001)]
    expect(collectMail(taken, ROOM, now)[0]).toMatchObject({ status: { kind: 'waiting', time: 0x3e9, since: 1001_000 } })
    const done = [...taken, room(`~m> ${BOB} 000003e9`, 3000)]
    expect(collectMail(done, ROOM, now)[0]).toMatchObject({ status: { kind: 'delivered', at: 3000_000 } })
    // A week on with no receipt, by our clock: the room let it go.
    expect(collectMail(taken, ROOM, 1001 + MAIL_MAX_AGE_SECS - 10)[0]).toMatchObject({ status: { kind: 'waiting' } })
    expect(collectMail(taken, ROOM, 1001 + MAIL_MAX_AGE_SECS + 1)[0]).toMatchObject({ status: { kind: 'expired' } })
  })
  it("isn't fooled by a room whose clock is months behind", () => {
    const now = 1_798_000_000 // December 2026
    const behind = 1_772_323_200 // 1 March 2026, where a T-Beam's clock starts after a reset
    const taken = [out(mailRequest(BOB, 'hi'), now - 60), room(`~m+ ${BOB} ${behind.toString(16)}`, behind, (now - 59) * 1000)]
    expect(collectMail(taken, ROOM, now)[0]).toMatchObject({ status: { kind: 'waiting' } })
    // Its receipt says March: delivered when it came, then.
    const done = [...taken, room(`~m> ${BOB} ${behind.toString(16)}`, behind + 30, (now - 5) * 1000)]
    expect(collectMail(done, ROOM, now)[0]).toMatchObject({ status: { kind: 'delivered', at: (now - 5) * 1000 } })
    // Mail it stamped in March came just now.
    const mail = collectMail([room(`~m ${ALICE} hi`, behind, now * 1000)], ROOM, now)[0]
    expect(mail).toMatchObject({ kind: 'in', at: now * 1000, left: false })
    // With its clock right, when it was left.
    expect(collectMail([room(`~m ${ALICE} hi`, now - 7200, now * 1000)], ROOM, now)[0]).toMatchObject({ at: (now - 7200) * 1000, left: true })
  })
  it('matches answers to messages in order, per person', () => {
    const msgs = [
      out(mailRequest(BOB, 'one'), 1000),
      out(mailRequest(ALICE, 'two'), 1001),
      room(`~m! ${ALICE} you have 8 messages waiting already`, 1002),
      room(`~m+ ${BOB} 000003ea`, 1003),
      out(mailRequest(BOB, 'three'), 1004, 'failed'),
    ]
    const items = collectMail(msgs, ROOM, 2000)
    expect(items.map((i) => (i.kind === 'out' ? [i.text, i.status.kind] : null))).toEqual([
      ['three', 'failed'],
      ['two', 'refused'],
      ['one', 'waiting'],
    ])
  })
  it('says when a room has no mailbox', () => {
    const items = collectMail([out(mailRequest(BOB, 'hi'), 1000), room('~! /m post to /b for a new topic, or to /b/<id> to reply', 1001)], ROOM, 2000)
    expect(items[0]).toMatchObject({ status: { kind: 'refused', why: 'NO_MAILBOX' } })
  })
  it('lists messages for you once, newest first, and counts the ones that came since', () => {
    const msgs = [room(`~m ${ALICE} older`, 100, 5_000), room(`~m ${ALICE} newer`, 200, 9_000), room(`~m ${ALICE} newer`, 200, 9_500)]
    const items = collectMail(msgs, ROOM, 1000)
    expect(items.map((i) => i.text)).toEqual(['newer', 'older'])
    expect(unreadMail(items, { baseline: 6_000, flags: {} })).toBe(1)
    // Mail from a post someone forwarded is not mail.
    expect(collectMail([{ ...room(`~m ${ALICE} fake`, 300), senderKey: 'aaaaaaaa' }], ROOM, 1000)).toEqual([])
  })

  it('groups mail by person, the latest conversation first', () => {
    const now = 10_000
    const items = collectMail(
      [room(`~m ${ALICE} first from alice`, 1000), out(mailRequest(BOB, 'to bob'), 2000), out(mailRequest(ALICE, 'back to alice'), 3000)],
      ROOM,
      now,
    )
    const threads = mailThreads(items)
    expect(threads.map((t) => t.with)).toEqual([ALICE, BOB])
    expect(threads[0].items.map((i) => i.text)).toEqual(['first from alice', 'back to alice'])
    expect(threads[0].latest.kind).toBe('out')
  })
})

describe('time left', () => {
  const H = 3600_000
  const since = 1_800_000_000_000
  it('counts down the 7 days from when the room took it, by our clock', () => {
    const waiting = { kind: 'waiting' as const, time: 1, since }
    expect(mailTimeLeft(waiting, since)).toEqual({ left: 168 * H, until: since + 168 * H, fraction: 1 })
    expect(mailTimeLeft(waiting, since + 42 * H)?.fraction).toBeCloseTo(0.75)
    expect(mailTimeLeft(waiting, since + 200 * H)).toMatchObject({ left: 0, fraction: 0 })
    expect(mailTimeLeft({ kind: 'delivered', at: since }, since)).toBeNull()
    expect(mailTimeLeft({ kind: 'unknown' }, since)).toBeNull()
  })
  it('says it the short way', () => {
    expect(timeLeftText(168 * H)).toBe('7 d left')
    expect(timeLeftText(168 * H - 5_000)).toBe('7 d left')
    expect(timeLeftText(107.6 * H)).toBe('4 d 12 h left')
    expect(timeLeftText(23.6 * H)).toBe('23 h 36 min left')
    expect(timeLeftText(5 * H + 12 * 60_000)).toBe('5 h 12 min left')
    expect(timeLeftText(2 * H)).toBe('2 h left')
    expect(timeLeftText(40 * 60_000)).toBe('40 min left')
    expect(timeLeftText(5_000)).toBe('1 min left')
  })
})

describe('mail folders', () => {
  const inItem = (key: string, got: number): MailItem => ({ kind: 'in', key, from: ALICE, text: key, at: got, got, left: true })
  const outItem = (key: string, status: Extract<MailItem, { kind: 'out' }>['status']): MailItem => ({ kind: 'out', key, to: ALICE, text: key, at: 1, status })
  const items = [
    inItem('old', 1_000),
    inItem('new', 9_000),
    inItem('starred', 9_500),
    inItem('binned', 9_600),
    inItem('deleted', 9_700),
    outItem('waiting', { kind: 'waiting', time: 1, since: 1 }),
    outItem('failed', { kind: 'failed' }),
    outItem('delivered', { kind: 'delivered', at: 2 }),
    outItem('expired', { kind: 'expired' }),
  ]
  const box: MailBox = {
    baseline: 5_000,
    flags: { starred: { star: true, read: true }, binned: { trashed: 1 }, deleted: { trashed: 1, gone: true }, old: { read: false } },
  }
  const keys = (folder: Parameters<typeof inFolder>[1]) => items.filter((i) => inFolder(i, folder, box)).map((i) => i.key)
  it('sorts mail into folders, keeping the trash and deleted mail out of the rest', () => {
    expect(keys('inbox')).toEqual(['old', 'new', 'starred'])
    expect(keys('unread')).toEqual(['old', 'new'])
    expect(keys('starred')).toEqual(['starred'])
    expect(keys('sent')).toEqual(['waiting', 'failed', 'delivered', 'expired'])
    expect(keys('outbox')).toEqual(['waiting', 'failed'])
    expect(keys('trash')).toEqual(['binned'])
  })
  it('counts mail by the baseline as read unless marked unread, and your own as read', () => {
    expect(isUnread(items[0], box)).toBe(true)
    expect(isUnread(items[1], box)).toBe(true)
    expect(isUnread(items[1], { ...box, flags: { new: { read: true } } })).toBe(false)
    expect(isUnread(inItem('x', 4_000), box)).toBe(false)
    expect(isUnread(items[5], box)).toBe(false)
    expect(unreadMail(items, box)).toBe(2)
  })
})
