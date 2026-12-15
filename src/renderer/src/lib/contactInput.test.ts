import { describe, expect, it } from 'vitest'
import { Writer, toHex } from './meshcore/bytes'
import { readContactInput } from './contactInput'
import { contactUri, channelUri } from './uri'

const key = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const keyHex = toHex(key)

function advert(name: string, type: number): string {
  const w = new Writer()
    .u8((4 << 2) | 1)
    .u8(0)
    .bytes(key)
    .u32(1700000000)
    .bytes(new Uint8Array(64))
    .u8(0x80 | type)
    .utf8(name)
  return toHex(w.toBytes())
}

describe('add contact input', () => {
  it('reads contact links', () => {
    expect(readContactInput(`  ${contactUri('Bob', key, 2)}\n`)).toMatchObject({ kind: 'link', name: 'Bob', type: 2 })
  })

  it('reads a raw public key, also grouped or prefixed', () => {
    for (const text of [keyHex, keyHex.toUpperCase(), `0x${keyHex}`, keyHex.match(/.{8}/g)!.join(' '), keyHex.match(/.{2}/g)!.join(':')]) {
      const r = readContactInput(text)
      expect(r.kind).toBe('key')
      if (r.kind === 'key') expect(toHex(r.publicKey)).toBe(keyHex)
    }
  })

  it('reads a signed advert, with or without meshcore://', () => {
    expect(readContactInput(advert('Ridge', 2))).toMatchObject({ kind: 'advert', name: 'Ridge', type: 2 })
    const r = readContactInput(`meshcore://${advert('Ridge', 2)}`)
    expect(r.kind).toBe('advert')
    if (r.kind === 'advert') expect(toHex(r.publicKey)).toBe(keyHex)
  })

  it('recognises channel links', () => {
    expect(readContactInput(channelUri('#hiking', new Uint8Array(16).fill(7)))).toMatchObject({ kind: 'channel', name: '#hiking' })
  })

  it('explains what is wrong', () => {
    expect(readContactInput('')).toEqual({ kind: 'empty' })
    expect(readContactInput('hello there')).toMatchObject({ kind: 'invalid' })
    expect(readContactInput(keyHex.slice(0, 40))).toEqual({ kind: 'invalid', reason: 'A public key is 64 hex characters. This has 40.' })
    expect(readContactInput('0'.repeat(64))).toMatchObject({ kind: 'invalid' })
    expect(readContactInput(`${keyHex}ab`)).toMatchObject({ kind: 'invalid' })
    expect(readContactInput('meshcore://contact/add?name=Bob&public_key=abcd')).toMatchObject({ kind: 'invalid' })
  })
})
