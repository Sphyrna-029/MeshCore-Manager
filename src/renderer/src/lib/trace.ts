import { AdvType } from './meshcore/constants'
import { bytesEqual, toHex } from './meshcore/bytes'
import { useMesh } from '@/store/mesh'

/**
 * Packs hop hashes for CMD_SEND_TRACE_PATH. Trace packets carry 1, 2 or 4-byte hashes, so meshes using
 * 3-byte path hashes get each hop widened to the 4-byte prefix of the matching repeater contact.
 */
export function buildTraceRoute(hops: Uint8Array[]): { path: Uint8Array; hashSize: number } {
  if (!hops.length) throw new Error('Add at least one repeater')
  let size = hops[0].length
  if (hops.some((h) => h.length !== size)) throw new Error('All hops must use the same hash size')
  let route = hops
  if (size === 3) {
    const repeaters = Object.values(useMesh.getState().contacts).filter((c) => c.type === AdvType.Repeater)
    route = hops.map((h) => {
      const matches = repeaters.filter((c) => bytesEqual(c.publicKey, h, 3))
      if (matches.length !== 1)
        throw new Error(`Traces use 1, 2 or 4-byte hashes, and ${toHex(h)} does not match exactly one repeater in your contacts`)
      return matches[0].publicKey.slice(0, 4)
    })
    size = 4
  }
  const path = new Uint8Array(route.length * size)
  route.forEach((h, i) => path.set(h, i * size))
  return { path, hashSize: size }
}
