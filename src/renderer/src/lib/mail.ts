/**
 * A web room's mailbox: messages left at the room for someone who isn't around, which it gives them the next time they
 * log in (the room server firmware's Mailbox.h).
 *
 *   POST /m <to> <text>     leaves one: <to> is the first 8 bytes of their key in hex, the text up to 120 bytes
 *   ~m+ <to> <time>         the room took it: its time is the message's id
 *   ~m! <to> <why>          the room didn't
 *   ~! /m <why>             a web room with no mailbox, which took it for a forum post
 *   ~m <from> <text>        a message for you, sent by the room at the time it was left
 *   ~m> <to> <time>         a receipt: the message left for <to> at <time> was delivered, at the receipt's time
 *
 * The room sends mail and receipts as plain messages of its own, which nobody else can send: chat from anyone else
 * comes with its author's key. So they count only when they come from the room itself.
 */
import { textBytes } from './webpage'

export const MAIL_PATH = '/m'
export const MAIL_TEXT_MAX = 120
/** How long the room keeps a message nobody has picked up. */
export const MAIL_MAX_AGE_SECS = 7 * 24 * 3600
/** Hex digits of a key that name the sender and recipient. */
export const MAIL_KEY_HEX = 16

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const HOUR = 3600_000
const DAY = 24 * HOUR

/** Leaves a message for the person whose key (hex) starts with `to`. */
export const mailRequest = (to: string, text: string) => `POST ${MAIL_PATH} ${to.slice(0, MAIL_KEY_HEX).toLowerCase()} ${oneLine(text)}`

/** How many bytes of text a message can have. */
export const mailTextBytes = (text: string) => textBytes(oneLine(text))

const REQUEST = /^POST \/m ([0-9a-f]{16}) ([\s\S]*)$/
export function parseMailRequest(text: string): { to: string; text: string } | null {
  const m = REQUEST.exec(text)
  return m ? { to: m[1], text: m[2] } : null
}

export type MailAnswer = { kind: 'taken'; to: string; time: number } | { kind: 'refused'; to: string | null; why: string }

export function parseMailAnswer(text: string): MailAnswer | null {
  const taken = /^~m\+ ([0-9a-f]{16}) ([0-9a-f]{8})$/.exec(text)
  if (taken) return { kind: 'taken', to: taken[1], time: parseInt(taken[2], 16) }
  const refused = /^~m! (\S+) (.+)$/s.exec(text)
  if (refused) return { kind: 'refused', to: /^[0-9a-f]{16}$/.test(refused[1]) ? refused[1] : null, why: refused[2] }
  // A web room without a mailbox took it for a forum post.
  const old = /^~! \/m (.+)$/s.exec(text)
  return old ? { kind: 'refused', to: null, why: 'NO_MAILBOX' } : null
}

export function parseMailDelivery(text: string): { from: string; text: string } | null {
  const m = /^~m ([0-9a-f]{16}) ([\s\S]*)$/.exec(text)
  return m ? { from: m[1], text: m[2] } : null
}

export function parseMailReceipt(text: string): { to: string; time: number } | null {
  const m = /^~m> ([0-9a-f]{16}) ([0-9a-f]{8})$/.exec(text)
  return m ? { to: m[1], time: parseInt(m[2], 16) } : null
}

interface MailMessage {
  direction: 'in' | 'out'
  text: string
  senderKey?: string
  senderTimestamp: number
  receivedAt: number
  status?: string
}

/** From the room itself: a plain message carries the room's whole key; a post forwarded from anyone else, a prefix. */
const fromRoom = (m: MailMessage, roomKey: string) => m.direction === 'in' && m.senderKey === roomKey

/** A room message that belongs to the mail view rather than the chat. */
export function isMailTraffic(m: MailMessage, roomKey: string): boolean {
  if (m.direction === 'out') return parseMailRequest(m.text) !== null
  return fromRoom(m, roomKey) && (parseMailAnswer(m.text) !== null || parseMailDelivery(m.text) !== null || parseMailReceipt(m.text) !== null)
}

export type SentStatus =
  | { kind: 'sending' }
  | { kind: 'failed' }
  /** The room has it, and keeps it until they log in or it is too old. time: its id; since: when we heard (ms). */
  | { kind: 'waiting'; time: number; since: number }
  | { kind: 'delivered'; at: number }
  | { kind: 'refused'; why: string }
  | { kind: 'expired' }
  /** The room took the message, but its answer never came. */
  | { kind: 'unknown' }

/** How long the room still keeps a message that's waiting, by this device's clock. null for any other message. */
export function mailTimeLeft(status: SentStatus, now = Date.now()): { left: number; until: number; fraction: number } | null {
  if (status.kind !== 'waiting') return null
  const keep = MAIL_MAX_AGE_SECS * 1000
  const until = status.since + keep
  const left = Math.max(0, until - now)
  return { left, until, fraction: Math.min(1, left / keep) }
}

/** "7 d", "4 d 12 h", "5 h 12 min", "40 min": to the hour past a day, and at least a minute. */
export function spanText(ms: number): string {
  const mins = ms >= 86_400_000 ? Math.round(ms / 3_600_000) * 60 : Math.max(1, Math.floor(ms / 60_000))
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  if (d) return h ? `${d} d ${h} h` : `${d} d`
  if (h) return m ? `${h} h ${m} min` : `${h} h`
  return `${m} min`
}

/** "7 d left", "4 d 12 h left", "5 h 12 min left", "40 min left". */
export const timeLeftText = (ms: number) => `${spanText(ms)} left`

export type MailItem =
  /** at: when it was left, or when it came here (got) if the room's clock can't be right; left says which. */
  | { kind: 'in'; key: string; from: string; text: string; at: number; got: number; left: boolean }
  | { kind: 'out'; key: string; to: string; text: string; at: number; status: SentStatus }

/**
 * The room's mail, as this device saw it: messages for you, and the ones you left with what became of them. Newest
 * first. `now` is in seconds.
 */
export function collectMail(messages: MailMessage[], roomKey: string, now: number): MailItem[] {
  const out: (MailItem & { kind: 'out' })[] = []
  const items: MailItem[] = []
  const receipts: { to: string; time: number; at: number; got: number }[] = []
  for (const m of messages) {
    if (m.direction === 'out') {
      const req = parseMailRequest(m.text)
      if (!req) continue
      const status: SentStatus = m.status === 'failed' ? { kind: 'failed' } : m.status === 'delivered' ? { kind: 'unknown' } : { kind: 'sending' }
      const item = { kind: 'out' as const, key: `o${m.senderTimestamp}|${m.receivedAt}`, to: req.to, text: req.text, at: m.senderTimestamp * 1000, status }
      out.push(item)
      items.push(item)
      continue
    }
    if (!fromRoom(m, roomKey)) continue
    const answer = parseMailAnswer(m.text)
    if (answer) {
      // The oldest of ours still waiting for an answer, to the same person if the room said who.
      const mine = out.find((o) => (o.status.kind === 'sending' || o.status.kind === 'unknown') && (answer.to === null || o.to === answer.to) && o.at <= m.receivedAt)
      if (mine) mine.status = answer.kind === 'taken' ? { kind: 'waiting', time: answer.time, since: m.receivedAt } : { kind: 'refused', why: answer.why }
      continue
    }
    const mail = parseMailDelivery(m.text)
    if (mail) {
      // The room stamps mail with its own clock, which is wrong after a reset until someone sets it: a time after it came,
      // or older than the room keeps mail, can't be when it was left.
      const at = m.senderTimestamp * 1000
      const left = at <= m.receivedAt + HOUR && m.receivedAt - at <= MAIL_MAX_AGE_SECS * 1000 + DAY
      items.push({ kind: 'in', key: `i${m.senderTimestamp}|${mail.from}`, from: mail.from, text: mail.text, at: left ? at : m.receivedAt, got: m.receivedAt, left })
      continue
    }
    const receipt = parseMailReceipt(m.text)
    if (receipt) receipts.push({ ...receipt, at: m.senderTimestamp * 1000, got: m.receivedAt })
  }
  for (const o of out) {
    if (o.status.kind !== 'waiting') continue
    const { time } = o.status
    const receipt = receipts.find((r) => r.to === o.to && r.time === time)
    // Delivered by the room's clock, unless that can't be: before we sent it, or after the receipt came.
    if (receipt) o.status = { kind: 'delivered', at: receipt.at >= o.at - HOUR && receipt.at <= receipt.got + HOUR ? receipt.at : receipt.got }
    // A week by our clock since the room took it, not by the room's, which may be far behind.
    else if (now * 1000 - o.status.since > MAIL_MAX_AGE_SECS * 1000) o.status = { kind: 'expired' }
  }
  // A message the room delivered twice (its ACK got lost) shows once.
  const seen = new Set<string>()
  return items
    .filter((i) => (i.kind === 'in' ? !seen.has(i.key) && (seen.add(i.key), true) : true))
    .sort((a, b) => b.at - a.at)
}

/** What this device keeps about one message: none of it goes to the room. */
export interface MailFlags {
  /** Read or unread by hand; without it, mail is read if it came by the box's baseline. */
  read?: boolean
  star?: boolean
  /** In the trash since then (ms). */
  trashed?: number
  /** Deleted from the trash: not shown anywhere again. */
  gone?: boolean
}

export interface MailBox {
  /** Mail for you that came here by this time (ms) counts as read, as it did before mail had read marks. */
  baseline: number
  flags: Record<string, MailFlags>
}

export type MailFolder = 'inbox' | 'unread' | 'starred' | 'sent' | 'outbox' | 'trash'

/** Sent mail that hasn't reached its person yet, and might: what the outbox holds. */
const OUTBOX = new Set<SentStatus['kind']>(['sending', 'unknown', 'waiting', 'failed'])

export function isUnread(item: MailItem, box: MailBox): boolean {
  return item.kind === 'in' && !(box.flags[item.key]?.read ?? item.got <= box.baseline)
}

export function inFolder(item: MailItem, folder: MailFolder, box: MailBox): boolean {
  const f = box.flags[item.key]
  if (f?.gone) return false
  if (folder === 'trash') return !!f?.trashed
  if (f?.trashed) return false
  switch (folder) {
    case 'inbox':
      return item.kind === 'in'
    case 'unread':
      return isUnread(item, box)
    case 'starred':
      return !!f?.star
    case 'sent':
      return item.kind === 'out'
    case 'outbox':
      return item.kind === 'out' && OUTBOX.has(item.status.kind)
  }
}

/** Mail for you that hasn't been read, leaving out the trash. */
export const unreadMail = (items: MailItem[], box: MailBox) => items.filter((i) => inFolder(i, 'unread', box)).length

/** The mail exchanged with one person through the room: what they left you and what you left them, oldest first. */
export interface MailThread {
  /** Their key: the first 16 hex digits. */
  with: string
  items: MailItem[]
  latest: MailItem
}

/** Mail by person, the most recent conversation first. */
export function mailThreads(items: MailItem[]): MailThread[] {
  const byPerson = new Map<string, MailItem[]>()
  for (const item of items) {
    const key = item.kind === 'in' ? item.from : item.to
    const list = byPerson.get(key)
    if (list) list.push(item)
    else byPerson.set(key, [item])
  }
  return [...byPerson]
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => a.at - b.at)
      return { with: key, items: sorted, latest: sorted[sorted.length - 1] }
    })
    .sort((a, b) => b.latest.at - a.latest.at)
}
