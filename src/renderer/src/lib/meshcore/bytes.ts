const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: false })

export const utf8 = (s: string): Uint8Array => encoder.encode(s)
export const fromUtf8 = (b: Uint8Array): string => decoder.decode(b)

export function toHex(b: Uint8Array): string {
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-f]/gi, '')
  if (clean.length % 2 !== 0) throw new Error('Hex string has an odd length')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function bytesEqual(a: Uint8Array, b: Uint8Array, len = Math.max(a.length, b.length)): boolean {
  if (a.length < len || b.length < len) return false
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) return false
  return true
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** Truncate a string so its UTF-8 encoding fits in maxBytes without splitting a code point. */
export function truncateUtf8(s: string, maxBytes: number): string {
  if (utf8(s).length <= maxBytes) return s
  let out = ''
  let used = 0
  for (const ch of s) {
    const n = utf8(ch).length
    if (used + n > maxBytes) break
    out += ch
    used += n
  }
  return out
}

export class Reader {
  private view: DataView
  pos = 0

  constructor(public readonly buf: Uint8Array) {
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  get remaining(): number {
    return this.buf.length - this.pos
  }

  private need(n: number) {
    if (this.pos + n > this.buf.length) throw new RangeError(`Frame too short: need ${n} bytes at ${this.pos}`)
  }

  u8(): number {
    this.need(1)
    return this.view.getUint8(this.pos++)
  }
  i8(): number {
    this.need(1)
    return this.view.getInt8(this.pos++)
  }
  u16(): number {
    this.need(2)
    const v = this.view.getUint16(this.pos, true)
    this.pos += 2
    return v
  }
  i16(): number {
    this.need(2)
    const v = this.view.getInt16(this.pos, true)
    this.pos += 2
    return v
  }
  u32(): number {
    this.need(4)
    const v = this.view.getUint32(this.pos, true)
    this.pos += 4
    return v
  }
  i32(): number {
    this.need(4)
    const v = this.view.getInt32(this.pos, true)
    this.pos += 4
    return v
  }
  bytes(n: number): Uint8Array {
    this.need(n)
    const v = this.buf.slice(this.pos, this.pos + n)
    this.pos += n
    return v
  }
  rest(): Uint8Array {
    const v = this.buf.slice(this.pos)
    this.pos = this.buf.length
    return v
  }
  /** Fixed-width field holding a NUL-terminated (or NUL-padded) UTF-8 string. */
  cstring(n: number): string {
    const raw = this.bytes(n)
    const end = raw.indexOf(0)
    return fromUtf8(end === -1 ? raw : raw.subarray(0, end))
  }
  restUtf8(): string {
    const raw = this.rest()
    const end = raw.indexOf(0)
    return fromUtf8(end === -1 ? raw : raw.subarray(0, end))
  }
}

export class Writer {
  private parts: number[] = []

  u8(v: number): this {
    this.parts.push(v & 0xff)
    return this
  }
  i8(v: number): this {
    return this.u8(v < 0 ? v + 256 : v)
  }
  u16(v: number): this {
    return this.u8(v).u8(v >>> 8)
  }
  u32(v: number): this {
    return this.u8(v).u8(v >>> 8).u8(v >>> 16).u8(v >>> 24)
  }
  i32(v: number): this {
    return this.u32(v >>> 0)
  }
  bytes(b: Uint8Array | number[]): this {
    for (const x of b) this.parts.push(x & 0xff)
    return this
  }
  /** Fixed-width, NUL-padded UTF-8 field. Truncates on a code point boundary, leaving room for a terminator. */
  cstring(s: string, n: number): this {
    const b = utf8(truncateUtf8(s, n - 1))
    const field = new Uint8Array(n)
    field.set(b)
    return this.bytes(field)
  }
  utf8(s: string): this {
    return this.bytes(utf8(s))
  }
  toBytes(): Uint8Array {
    return Uint8Array.from(this.parts)
  }
}
