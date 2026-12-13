/**
 * Path prefix clashes. Message paths name each repeater by the first byte (or 2-3 bytes) of its public key, so two
 * repeaters that share those bytes can't be told apart in a route or a trace.
 */

export interface PrefixNode {
  /** Full public key, hex. */
  key: string
  name: string
  /** In your contacts, rather than only heard advertising. */
  known: boolean
}

export interface Clash {
  /** The shared prefix, hex. */
  prefix: string
  nodes: PrefixNode[]
  /** The smallest hash size, in bytes, at which they all differ; null if even 3 bytes are shared. */
  resolvedAt: number | null
}

const MAX_HASH_SIZE = 3

/** Groups of two or more repeaters that share a prefix of `size` bytes, largest group first, then by prefix. */
export function findClashes(nodes: PrefixNode[], size: number): Clash[] {
  const groups = new Map<string, PrefixNode[]>()
  for (const n of nodes) {
    const prefix = n.key.slice(0, size * 2).toLowerCase()
    groups.set(prefix, [...(groups.get(prefix) ?? []), n])
  }
  const clashes: Clash[] = []
  for (const [prefix, group] of groups) {
    if (group.length < 2) continue
    let resolvedAt: number | null = null
    for (let s = size + 1; s <= MAX_HASH_SIZE; s++) {
      if (new Set(group.map((n) => n.key.slice(0, s * 2).toLowerCase())).size === group.length) {
        resolvedAt = s
        break
      }
    }
    clashes.push({ prefix, nodes: [...group].sort((a, b) => Number(b.known) - Number(a.known) || a.name.localeCompare(b.name)), resolvedAt })
  }
  return clashes.sort((a, b) => b.nodes.length - a.nodes.length || a.prefix.localeCompare(b.prefix))
}

/** Each clashing repeater's key, mapped to its clash. */
export function clashIndex(clashes: Clash[]): Map<string, Clash> {
  const index = new Map<string, Clash>()
  for (const c of clashes) for (const n of c.nodes) index.set(n.key, c)
  return index
}

/** "Summit Repeater", "Summit Repeater and Hilltop", "Summit Repeater and 2 others". */
export function otherNames(clash: Clash, key: string, nameOf: (n: PrefixNode) => string = (n) => n.name): string {
  const others = clash.nodes.filter((n) => n.key !== key).map(nameOf)
  if (others.length <= 2) return others.join(' and ')
  return `${others[0]} and ${others.length - 1} others`
}
