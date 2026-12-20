import type { Contact } from './meshcore/types'

/** Room posts name their author by the first 4 bytes of its key. */
const PREFIX_HEX = 8
const NONE: string[] = []

let cache: { contacts: Record<string, Contact>; byName: Map<string, string[]>; byPrefix: Map<string, string[]> } | null = null

/** Contacts by advertised name and by key prefix, built once for each version of the contact list. */
function index(contacts: Record<string, Contact>) {
  if (cache?.contacts === contacts) return cache
  const byName = new Map<string, string[]>()
  const byPrefix = new Map<string, string[]>()
  const add = (map: Map<string, string[]>, k: string, key: string) => map.set(k, [...(map.get(k) ?? []), key])
  for (const [key, c] of Object.entries(contacts)) {
    if (c.name) add(byName, c.name, key)
    add(byPrefix, key.slice(0, PREFIX_HEX), key)
  }
  cache = { contacts, byName, byPrefix }
  return cache
}

/**
 * The contacts a channel or room message may have come from, as public keys. A room post names its author by key
 * prefix; a channel message only by name, which more than one contact can advertise. Empty when no contact matches.
 */
export function senderKeys(m: { senderKey?: string; senderName?: string }, contacts: Record<string, Contact>): string[] {
  const { byName, byPrefix } = index(contacts)
  if (m.senderKey) return byPrefix.get(m.senderKey.slice(0, PREFIX_HEX).toLowerCase()) ?? NONE
  return (m.senderName && byName.get(m.senderName)) || NONE
}
