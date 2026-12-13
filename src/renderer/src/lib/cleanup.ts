/** Picking contacts to remove from the radio to free space. */
import { ContactFlag, OUT_PATH_UNKNOWN } from './meshcore/constants'
import { pathHashCount } from './meshcore/path'
import type { Contact } from './meshcore/types'

export type Distance = 'any' | 'flood' | '2' | '3'

export interface CleanupRules {
  /** Only contacts not heard for this many days; null to ignore when they were heard. */
  notHeardDays: number | null
  /** Advert types to include. */
  types: number[]
  /** 'flood': no stored route; '2' / '3': a stored route at least that many hops long. */
  distance: Distance
  keepMessaged: boolean
  keepNoted: boolean
}

export interface Candidate {
  key: string
  contact: Contact
  /** When it was last heard, in ms; 0 if never. */
  heardAt: number
}

export interface Keep {
  /** Contacts you have a conversation with. */
  messaged: Set<string>
  /** Contacts with a nickname or notes. */
  noted: Set<string>
}

const DAY_MS = 86_400_000

/**
 * The later of when this app last heard the contact and the time in its last advert, which comes from the contact's own
 * clock. An advert time in the future counts as now, so a contact with a fast clock is never treated as old.
 */
export function lastHeardAt(c: Contact, heardHere: number | undefined, now: number): number {
  return Math.min(now, Math.max(heardHere ?? 0, c.lastAdvert * 1000))
}

function matchesDistance(c: Contact, distance: Distance): boolean {
  if (distance === 'any') return true
  if (distance === 'flood') return c.outPathLen === OUT_PATH_UNKNOWN
  return c.outPathLen !== OUT_PATH_UNKNOWN && pathHashCount(c.outPathLen) >= Number(distance)
}

/** Contacts the rules pick, oldest first. Favorites are never picked. */
export function cleanupCandidates(
  contacts: Record<string, Contact>,
  heardHere: Record<string, number>,
  rules: CleanupRules,
  keep: Keep,
  now: number,
): Candidate[] {
  const cutoff = rules.notHeardDays === null ? null : now - rules.notHeardDays * DAY_MS
  const out: Candidate[] = []
  for (const [key, c] of Object.entries(contacts)) {
    if (c.flags & ContactFlag.Favourite) continue
    if (rules.keepMessaged && keep.messaged.has(key)) continue
    if (rules.keepNoted && keep.noted.has(key)) continue
    if (!rules.types.includes(c.type)) continue
    if (!matchesDistance(c, rules.distance)) continue
    const heardAt = lastHeardAt(c, heardHere[key], now)
    if (cutoff !== null && heardAt > cutoff) continue
    out.push({ key, contact: c, heardAt })
  }
  return out.sort((a, b) => a.heardAt - b.heardAt || a.contact.name.localeCompare(b.contact.name))
}
