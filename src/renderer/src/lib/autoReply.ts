import { formatClock } from './format'
import { truncateUtf8 } from './meshcore/bytes'

/*
 * Auto replies: rules on a channel that answer some of its messages for you, while the app is open and connected.
 * Every reply goes out over the mesh like one you'd type, so the limits here keep them few.
 */

export type Trigger = 'mention' | 'contains' | 'starts' | 'any'

export interface AutoReplyRule {
  id: string
  /** The channel's conversation key, `ch:<secret hex>`. */
  conv: string
  enabled: boolean
  trigger: Trigger
  /** For contains and starts: any of these matches, whatever the capitals. */
  words: string[]
  /** Only messages that came this many hops or fewer. null: any. */
  maxHops: number | null
  /** The reply, with {placeholders} filled in from the message. */
  response: string
  /** Seconds to wait before replying, so the reply doesn't collide with repeats of the message. */
  delay: number
  /** Seconds before this rule answers the same sender again. */
  cooldown: number
}

/** A channel message, as the rules see it. */
export interface Incoming {
  sender: string
  text: string
  hops: number
  /** Hop prefixes it came through, nearest the sender first. null: the packet wasn't in the radio's log. */
  path: string[] | null
  snr?: number
  /** When it arrived, ms. */
  at: number
  channel: string
}

export const PLACEHOLDERS = [
  { key: 'mention', hint: 'Mentions the sender: @[Alice]' },
  { key: 'sender', hint: 'The sender’s name' },
  { key: 'hops', hint: 'How many repeaters relayed it' },
  { key: 'path', hint: 'The repeaters it came through, as key prefixes, or “direct”' },
  { key: 'snr', hint: 'Signal-to-noise ratio of the copy you heard, in dB' },
  { key: 'time', hint: 'When it arrived' },
  { key: 'channel', hint: 'The channel’s name' },
] as const

/** A message to preview a reply with. */
export const SAMPLE: Incoming = { sender: 'Alice', text: 'test', hops: 2, path: ['3a', '7c'], snr: 7.5, at: Date.UTC(2026, 0, 1, 14, 5), channel: '#test' }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const WORD = '[\\p{L}\\p{N}_]'

/** The word or phrase on its own, not inside a longer word: "test" is in "test 123" and "a test!", not "testing". */
function containsWord(text: string, word: string) {
  return new RegExp(`(?<!${WORD})${escape(word)}(?!${WORD})`, 'iu').test(text)
}

/** The message starts with the word, after any @mentions: "!ping", "!ping 3" and "@[Bot] !ping", not "!pinged". */
function startsWithWord(text: string, word: string) {
  const rest = text.replace(/^(\s*@\[[^\]]*\])+/, '').trimStart()
  return new RegExp(`^${escape(word)}(?!${WORD})`, 'iu').test(rest)
}

export function ruleMatches(rule: AutoReplyRule, msg: Incoming, selfName: string): boolean {
  if (!rule.enabled) return false
  if (rule.maxHops !== null && msg.hops > rule.maxHops) return false
  const words = rule.words.map((w) => w.trim()).filter(Boolean)
  switch (rule.trigger) {
    case 'mention':
      return !!selfName && msg.text.includes(`@[${selfName}]`)
    case 'contains':
      return words.some((w) => containsWord(msg.text, w))
    case 'starts':
      return words.some((w) => startsWithWord(msg.text, w))
    case 'any':
      return true
  }
}

/** The rule that answers a message: the first of the channel's rules that matches. */
export const pickRule = (rules: AutoReplyRule[], msg: Incoming, selfName: string) => rules.find((r) => ruleMatches(r, msg, selfName))

/** The reply's text, cut to fit one message. Unknown placeholders stay as typed. */
export function renderReply(template: string, msg: Incoming, use24h: boolean, maxBytes: number): string {
  const values: Record<string, string> = {
    mention: `@[${msg.sender}]`,
    sender: msg.sender,
    hops: String(msg.hops),
    path: msg.path === null ? 'unknown' : msg.path.length ? msg.path.join(',') : 'direct',
    snr: msg.snr === undefined ? '?' : msg.snr.toFixed(1),
    time: formatClock(msg.at, use24h),
    channel: msg.channel,
  }
  const text = template.replace(/\{(\w+)\}/g, (all, k: string) => values[k.toLowerCase()] ?? all).trim()
  return truncateUtf8(text, maxBytes)
}

/** At most this many auto replies a minute, across every channel and rule. */
export const REPLIES_PER_MINUTE = 6

/**
 * Keeps auto replies few: a rule answers a sender once per its cooldown, and all rules together send at most
 * REPLIES_PER_MINUTE. That also stops two bots answering each other for ever.
 */
export class ReplyLimiter {
  private last = new Map<string, number>()
  private sent: number[] = []

  /** Whether the rule may answer this sender now; if so, the reply is counted. */
  take(rule: AutoReplyRule, sender: string, now: number): boolean {
    const key = `${rule.id}|${sender}`
    const last = this.last.get(key)
    if (last !== undefined && now - last < rule.cooldown * 1000) return false
    this.sent = this.sent.filter((t) => now - t < 60_000)
    if (this.sent.length >= REPLIES_PER_MINUTE) return false
    this.last.set(key, now)
    this.sent.push(now)
    return true
  }
}

const quoted = (words: string[]) =>
  words
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => `“${w}”`)
    .join(', ')

/** The rule in a few words: "When a message contains “test”, “ping” · up to 2 hops". */
export function describeRule(rule: AutoReplyRule): string {
  const when =
    rule.trigger === 'mention'
      ? 'When someone mentions you'
      : rule.trigger === 'contains'
        ? `When a message contains ${quoted(rule.words) || '…'}`
        : rule.trigger === 'starts'
          ? `When a message starts with ${quoted(rule.words) || '…'}`
          : 'Every message'
  const reach = rule.maxHops === null ? '' : rule.maxHops === 0 ? ' · direct only' : ` · up to ${rule.maxHops} hop${rule.maxHops === 1 ? '' : 's'}`
  return when + reach
}

/** Words typed as a comma-separated list. */
export const parseWords = (input: string) =>
  input
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean)
