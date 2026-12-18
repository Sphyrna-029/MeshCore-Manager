import { create } from 'zustand'
import type { AutoReplyRule, Trigger } from '@/lib/autoReply'

const STORAGE_KEY = 'meshcore-auto-replies'
const TRIGGERS: Trigger[] = ['mention', 'contains', 'starts', 'any']

const isRule = (r: unknown): r is AutoReplyRule => {
  const x = r as AutoReplyRule
  return (
    !!x &&
    typeof x.id === 'string' &&
    typeof x.conv === 'string' &&
    x.conv.startsWith('ch:') &&
    typeof x.enabled === 'boolean' &&
    TRIGGERS.includes(x.trigger) &&
    Array.isArray(x.words) &&
    x.words.every((w) => typeof w === 'string') &&
    (x.maxHops === null || Number.isInteger(x.maxHops)) &&
    typeof x.response === 'string' &&
    Number.isFinite(x.delay) &&
    Number.isFinite(x.cooldown)
  )
}

function load(): AutoReplyRule[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter(isRule) : []
  } catch {
    return []
  }
}

/** Auto reply rules on every channel, kept on this computer for any radio that has the channel. In the order made. */
export const useAutoReplies = create<{ rules: AutoReplyRule[] }>(() => ({ rules: load() }))

function save(rules: AutoReplyRule[]) {
  useAutoReplies.setState({ rules })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rules))
  } catch {
    /* storage full or disabled */
  }
}

/** Adds the rule, or replaces the one with its id. */
export function saveRule(rule: AutoReplyRule) {
  const rules = useAutoReplies.getState().rules
  save(rules.some((r) => r.id === rule.id) ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule])
}

export function removeRule(id: string) {
  save(useAutoReplies.getState().rules.filter((r) => r.id !== id))
}

/** Puts a deleted rule back where it was: the first rule that matches answers, so the order matters. */
export function restoreRule(rule: AutoReplyRule, index: number) {
  const rules = useAutoReplies.getState().rules.filter((r) => r.id !== rule.id)
  save([...rules.slice(0, index), rule, ...rules.slice(index)])
}

export function setRuleEnabled(id: string, enabled: boolean) {
  save(useAutoReplies.getState().rules.map((r) => (r.id === id ? { ...r, enabled } : r)))
}

/** A new rule for a channel, as the editor starts it. */
export const newRule = (conv: string): AutoReplyRule => ({
  id: crypto.randomUUID(),
  conv,
  enabled: true,
  trigger: 'mention',
  words: [],
  maxHops: null,
  response: '{mention} heard you. Hops: {hops}, path: {path}, SNR: {snr} dB',
  delay: 5,
  cooldown: 60,
})
