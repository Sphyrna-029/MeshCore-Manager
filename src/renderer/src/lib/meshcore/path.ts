import { OUT_PATH_UNKNOWN } from './constants'
import { toHex } from './bytes'

/** Encoded path_len: low 6 bits = hop count, top 2 bits = hash size - 1. */
export const pathHashCount = (pathLen: number) => pathLen & 63
export const pathHashSize = (pathLen: number) => (pathLen >> 6) + 1
export const pathByteLen = (pathLen: number) =>
  pathLen === OUT_PATH_UNKNOWN ? 0 : pathHashCount(pathLen) * pathHashSize(pathLen)

export function isValidPathLen(pathLen: number): boolean {
  const size = pathHashSize(pathLen)
  return size !== 4 && pathHashCount(pathLen) * size <= 64
}

export function encodePathLen(hops: number, hashSize: number): number {
  return ((hashSize - 1) << 6) | (hops & 63)
}

/** Split encoded path bytes into per-hop hashes. */
export function splitPath(pathLen: number, path: Uint8Array): Uint8Array[] {
  if (pathLen === OUT_PATH_UNKNOWN) return []
  const size = pathHashSize(pathLen)
  const out: Uint8Array[] = []
  for (let i = 0; i < pathHashCount(pathLen); i++) out.push(path.slice(i * size, (i + 1) * size))
  return out
}

export function formatPath(pathLen: number, path: Uint8Array): string {
  if (pathLen === OUT_PATH_UNKNOWN) return 'Flood'
  const hops = splitPath(pathLen, path)
  if (hops.length === 0) return 'Direct'
  return hops.map((h) => toHex(h)).join(' → ')
}

/** Parse "a1,b2,c3" or "a1 b2 c3" into an encoded path. All hops must share one hash size. */
export function parsePathString(input: string): { pathLen: number; path: Uint8Array } {
  const parts = input
    .split(/[\s,>→-]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0) return { pathLen: 0, path: new Uint8Array(0) }
  const size = parts[0].length / 2
  if (![1, 2, 3].includes(size) || parts.some((p) => p.length !== size * 2 || /[^0-9a-f]/i.test(p))) {
    throw new Error('Each hop must be 1, 2 or 3 bytes of hex, all the same size')
  }
  if (parts.length * size > 64) throw new Error('Path is longer than 64 bytes')
  const path = new Uint8Array(parts.length * size)
  parts.forEach((p, i) => {
    for (let j = 0; j < size; j++) path[i * size + j] = parseInt(p.slice(j * 2, j * 2 + 2), 16)
  })
  return { pathLen: encodePathLen(parts.length, size), path }
}

export function hopLabel(pathLen: number): string {
  if (pathLen === OUT_PATH_UNKNOWN) return 'Flood'
  const n = pathHashCount(pathLen)
  return n === 0 ? 'Direct' : `${n} hop${n === 1 ? '' : 's'}`
}
