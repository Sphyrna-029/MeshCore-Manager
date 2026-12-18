import { describe, expect, it } from 'vitest'
import { describeRule, parseWords, pickRule, renderReply, ReplyLimiter, REPLIES_PER_MINUTE, ruleMatches, SAMPLE, type AutoReplyRule, type Incoming } from './autoReply'

const rule = (patch: Partial<AutoReplyRule> = {}): AutoReplyRule => ({
  id: 'r1',
  conv: 'ch:00',
  enabled: true,
  trigger: 'contains',
  words: ['test'],
  maxHops: null,
  response: '{mention} got it',
  delay: 5,
  cooldown: 60,
  ...patch,
})
const msg = (text: string, patch: Partial<Incoming> = {}): Incoming => ({ ...SAMPLE, text, ...patch })

describe('ruleMatches', () => {
  it('finds a word on its own, whatever the capitals', () => {
    const r = rule({ words: ['test', 'good morning'] })
    expect(ruleMatches(r, msg('test'), 'Me')).toBe(true)
    expect(ruleMatches(r, msg('Just a TEST!'), 'Me')).toBe(true)
    expect(ruleMatches(r, msg('Good  morning'), 'Me')).toBe(false)
    expect(ruleMatches(r, msg('good morning all'), 'Me')).toBe(true)
    expect(ruleMatches(r, msg('testing 123'), 'Me')).toBe(false)
    expect(ruleMatches(r, msg('protest'), 'Me')).toBe(false)
  })

  it('takes words that start with punctuation, and ones in other scripts', () => {
    expect(ruleMatches(rule({ words: ['!ping'] }), msg('hey !ping'), 'Me')).toBe(true)
    expect(ruleMatches(rule({ words: ['kia ora'] }), msg('Kia ora koutou'), 'Me')).toBe(true)
    expect(ruleMatches(rule({ words: ['привет'] }), msg('Привет всем'), 'Me')).toBe(true)
  })

  it('matches a command at the start, after any mentions', () => {
    const r = rule({ trigger: 'starts', words: ['!ping'] })
    expect(ruleMatches(r, msg('!ping'), 'Me')).toBe(true)
    expect(ruleMatches(r, msg('!PING 3'), 'Me')).toBe(true)
    expect(ruleMatches(r, msg('@[Bot] !ping'), 'Me')).toBe(true)
    expect(ruleMatches(r, msg('!pinged'), 'Me')).toBe(false)
    expect(ruleMatches(r, msg('say !ping'), 'Me')).toBe(false)
  })

  it('matches a mention of your own name only', () => {
    const r = rule({ trigger: 'mention' })
    expect(ruleMatches(r, msg('@[Mock Radio] you there?'), 'Mock Radio')).toBe(true)
    expect(ruleMatches(r, msg('@[Mock] you there?'), 'Mock Radio')).toBe(false)
    expect(ruleMatches(r, msg('Mock Radio you there?'), 'Mock Radio')).toBe(false)
    expect(ruleMatches(r, msg('@[] hi'), '')).toBe(false)
  })

  it('leaves out messages from too far, and rules that are off', () => {
    expect(ruleMatches(rule({ maxHops: 2 }), msg('test', { hops: 2 }), 'Me')).toBe(true)
    expect(ruleMatches(rule({ maxHops: 2 }), msg('test', { hops: 3 }), 'Me')).toBe(false)
    expect(ruleMatches(rule({ maxHops: 0 }), msg('test', { hops: 0 }), 'Me')).toBe(true)
    expect(ruleMatches(rule({ enabled: false }), msg('test'), 'Me')).toBe(false)
    expect(ruleMatches(rule({ words: ['  '] }), msg('test'), 'Me')).toBe(false)
  })

  it('answers with the first rule that matches', () => {
    const rules = [rule({ id: 'a', words: ['ping'] }), rule({ id: 'b', trigger: 'any' }), rule({ id: 'c' })]
    expect(pickRule(rules, msg('test'), 'Me')?.id).toBe('b')
    expect(pickRule(rules.slice(2), msg('nothing'), 'Me')).toBeUndefined()
  })
})

describe('renderReply', () => {
  it('fills in the message’s details', () => {
    const at = new Date(2026, 0, 1, 14, 5).getTime()
    expect(renderReply('{mention} {hops} hops via {path}, SNR {snr} dB at {time} in {channel}', msg('test', { at }), true, 200)).toBe(
      '@[Alice] 2 hops via 3a,7c, SNR 7.5 dB at 14:05 in #test',
    )
  })

  it('says how it came when there was no relay, or no log of it', () => {
    expect(renderReply('{path} {snr}', msg('x', { hops: 0, path: [], snr: undefined }), true, 200)).toBe('direct ?')
    expect(renderReply('{PATH}', msg('x', { path: null }), true, 200)).toBe('unknown')
  })

  it('keeps unknown placeholders and cuts to fit', () => {
    expect(renderReply('{nope} {sender}', msg('x'), true, 200)).toBe('{nope} Alice')
    expect(renderReply('{sender} 🙂🙂🙂', msg('x'), true, 10)).toBe('Alice 🙂')
  })
})

describe('ReplyLimiter', () => {
  it('waits out a rule’s cooldown for each sender', () => {
    const l = new ReplyLimiter()
    const r = rule({ cooldown: 30 })
    expect(l.take(r, 'Alice', 0)).toBe(true)
    expect(l.take(r, 'Alice', 29_000)).toBe(false)
    expect(l.take(r, 'Bob', 29_000)).toBe(true)
    expect(l.take(r, 'Alice', 30_000)).toBe(true)
    expect(l.take(rule({ id: 'r2' }), 'Alice', 30_000)).toBe(true)
  })

  it('caps the replies of all rules together', () => {
    const l = new ReplyLimiter()
    for (let i = 0; i < REPLIES_PER_MINUTE; i++) expect(l.take(rule({ id: `r${i}` }), 'Alice', i)).toBe(true)
    expect(l.take(rule({ id: 'more' }), 'Alice', 1000)).toBe(false)
    expect(l.take(rule({ id: 'more' }), 'Alice', 60_000)).toBe(true)
  })
})

describe('describeRule', () => {
  it('says what a rule answers', () => {
    expect(describeRule(rule({ words: ['test', 'ping'], maxHops: 2 }))).toBe('When a message contains “test”, “ping” · up to 2 hops')
    expect(describeRule(rule({ trigger: 'starts', words: ['!ping'], maxHops: 0 }))).toBe('When a message starts with “!ping” · direct only')
    expect(describeRule(rule({ trigger: 'mention' }))).toBe('When someone mentions you')
    expect(describeRule(rule({ trigger: 'any', maxHops: 1 }))).toBe('Every message · up to 1 hop')
  })
  it('reads a typed word list', () => expect(parseWords(' test, , good morning ,')).toEqual(['test', 'good morning']))
})
