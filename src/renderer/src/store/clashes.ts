import { AdvType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import type { Contact } from '@/lib/meshcore/types'
import { clashIndex, findClashes, type Clash, type PrefixNode } from '@/lib/prefixes'
import { useMesh } from './mesh'

export interface Clashes {
  /** Bytes per repeater in the paths your radio sends. */
  size: number
  list: Clash[]
  byKey: Map<string, Clash>
}

type Discovered = Record<string, { contact: Contact }>

let cache: { contacts: unknown; discovered: unknown; size: number; result: Clashes } | null = null

/** Your repeater contacts, plus repeaters heard advertising that you haven't added. */
function repeaters(contacts: Record<string, Contact>, discovered: Discovered): PrefixNode[] {
  const nodes = new Map<string, PrefixNode>()
  for (const { contact: c } of Object.values(discovered)) {
    if (c.type === AdvType.Repeater) nodes.set(toHex(c.publicKey), { key: toHex(c.publicKey), name: c.name, known: false })
  }
  for (const c of Object.values(contacts)) {
    if (c.type === AdvType.Repeater) nodes.set(toHex(c.publicKey), { key: toHex(c.publicKey), name: c.name, known: true })
  }
  return [...nodes.values()]
}

/** Repeaters that share a path prefix at `size` bytes. */
export function clashesFor(contacts: Record<string, Contact>, discovered: Discovered, size: number): Clashes {
  if (cache?.contacts === contacts && cache.discovered === discovered && cache.size === size) return cache.result
  const list = findClashes(repeaters(contacts, discovered), size)
  const result = { size, list, byKey: clashIndex(list) }
  cache = { contacts, discovered, size, result }
  return result
}

export function useClashes(): Clashes {
  const contacts = useMesh((s) => s.contacts)
  const discovered = useMesh((s) => s.discovered)
  const size = useMesh((s) => (s.deviceInfo?.pathHashMode ?? 0) + 1)
  return clashesFor(contacts, discovered, size)
}

/** Clash counts at each hash size, for choosing one. */
export function clashCounts(contacts: Record<string, Contact>, discovered: Discovered): number[] {
  const nodes = repeaters(contacts, discovered)
  return [1, 2, 3].map((size) => findClashes(nodes, size).length)
}
