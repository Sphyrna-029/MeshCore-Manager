import type { Contact } from './meshcore/types'

/** A node whose messages are ignored on this computer. */
export interface BlockedNode {
  /**
   * Its public key in hex, whole or a prefix of at least 4 bytes (room posts name their author by 4).
   * Matches direct messages, room posts and adverts.
   */
  key?: string
  /** The name it used when blocked. Channel messages carry only a name, so they are matched on this. */
  name: string
  /** Its AdvType, for the icon. */
  type?: number
  at: number
}

/** Shortest key prefix, in hex, that blocking will match on. */
export const MIN_PREFIX = 8

/** One id per entry: the key, or the name for a sender known only by name. */
export const blockId = (b: Pick<BlockedNode, 'key' | 'name'>) => b.key ?? `name:${b.name}`

/** Whole keys and prefixes name the same node when one starts with the other. */
export function sameNode(a: string, b: string): boolean {
  if (a.length < MIN_PREFIX || b.length < MIN_PREFIX) return false
  return a.startsWith(b) || b.startsWith(a)
}

/** The entry blocking this key or key prefix, if any. */
export function findBlockedKey(list: readonly BlockedNode[], key: string): BlockedNode | undefined {
  const k = key.toLowerCase()
  return list.find((b) => b.key !== undefined && sameNode(b.key, k))
}

/**
 * Sender names to hide in channels: each entry's name at the time it was blocked, plus the name a blocked
 * contact advertises now, so a rename doesn't get round the block.
 */
export function blockedNames(list: readonly BlockedNode[], contacts: Record<string, Contact | undefined>): Set<string> {
  const names = new Set<string>()
  const keyed = list.filter((b) => b.key !== undefined)
  for (const b of list) if (b.name) names.add(b.name)
  if (keyed.length) {
    for (const [key, c] of Object.entries(contacts)) {
      if (c?.name && keyed.some((b) => sameNode(b.key!, key))) names.add(c.name)
    }
  }
  return names
}

/**
 * What to block for a channel sender, known only by name. A name that exactly one contact advertises is taken
 * to be that contact, as nicknames are, so its direct messages are blocked too.
 */
export function entryForSender(name: string, contacts: Record<string, Contact | undefined>): Omit<BlockedNode, 'at'> {
  const matches = Object.entries(contacts).filter(([, c]) => c?.name === name)
  if (matches.length === 1) {
    const [key, c] = matches[0]
    return { key, name, type: c!.type }
  }
  return { name }
}

/** What to block for a room post's author, known by a key prefix and the name shown for it. */
export function entryForAuthor(prefix: string, name: string, contacts: Record<string, Contact | undefined>): Omit<BlockedNode, 'at'> {
  const found = Object.entries(contacts).find(([key]) => sameNode(key, prefix))
  if (found) return { key: found[0], name: found[1]!.name, type: found[1]!.type }
  return { key: prefix.toLowerCase(), name }
}
