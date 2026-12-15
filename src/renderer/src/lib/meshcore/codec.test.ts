import { describe, expect, it } from 'vitest'
import { Writer, fromHex, toHex, utf8 } from './bytes'
import { decodeFrame, encode } from './codec'
import { Push, Resp } from './constants'
import { StreamFramer } from './transports/transport'
import { channelHash, decryptGroupPayload, hashtagChannelSecret, parseGroupText, PUBLIC_SECRET, splitSender } from './crypto'
import { ecb } from '@noble/ciphers/aes.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { decodeLpp } from './lpp'
import { parsePathString, formatPath, pathByteLen } from './path'
import { decodePacket } from './packet'

describe('frames', () => {
  it('decodes SELF_INFO', () => {
    const key = new Uint8Array(32).fill(0xab)
    const f = new Writer()
      .u8(Resp.SelfInfo)
      .u8(1)
      .i8(22)
      .i8(30)
      .bytes(key)
      .i32(-33865100)
      .i32(151209300)
      .u8(1)
      .u8(1)
      .u8((2 << 4) | (1 << 2) | 0)
      .u8(1)
      .u32(915000)
      .u32(250000)
      .u8(11)
      .u8(5)
      .utf8('Test Radio 📻')
      .toBytes()
    const d = decodeFrame(f)
    expect(d.code).toBe(Resp.SelfInfo)
    if (d.code !== Resp.SelfInfo) return
    expect(d.info.name).toBe('Test Radio 📻')
    expect(d.info.lat).toBeCloseTo(-33.8651)
    expect(d.info.lon).toBeCloseTo(151.2093)
    expect(d.info.radioFreq).toBe(915)
    expect(d.info.radioBw).toBe(250)
    expect(d.info.telemetryModeEnv).toBe(2)
    expect(d.info.telemetryModeLoc).toBe(1)
    expect(toHex(d.info.publicKey)).toBe('ab'.repeat(32))
  })

  it('decodes a contact', () => {
    const f = new Writer()
      .u8(Resp.Contact)
      .bytes(new Uint8Array(32).fill(1))
      .u8(2)
      .u8(1)
      .u8(0x42)
      .bytes(new Uint8Array(64).fill(7))
      .cstring('Hilltop RPT', 32)
      .u32(1700000000)
      .i32(1000000)
      .i32(-2000000)
      .u32(1700000100)
      .toBytes()
    const d = decodeFrame(f)
    if (d.code !== Resp.Contact) throw new Error('wrong code')
    expect(d.contact.name).toBe('Hilltop RPT')
    expect(d.contact.type).toBe(2)
    expect(d.contact.lat).toBe(1)
    expect(d.contact.lon).toBe(-2)
    expect(pathByteLen(d.contact.outPathLen)).toBe(4) // 2 hops x 2 bytes
  })

  it('decodes V3 contact message with signed author prefix', () => {
    const f = new Writer()
      .u8(Resp.ContactMsgRecvV3)
      .i8(-26)
      .u16(0)
      .bytes([1, 2, 3, 4, 5, 6])
      .u8(0xff)
      .u8(2)
      .u32(1234)
      .bytes([9, 9, 9, 9])
      .utf8('hello room')
      .toBytes()
    const d = decodeFrame(f)
    if (d.code !== Resp.ContactMsgRecvV3) throw new Error('wrong code')
    expect(d.msg.snr).toBe(-6.5)
    expect(d.msg.authorPrefix).toEqual(new Uint8Array([9, 9, 9, 9]))
    expect(d.msg.text).toBe('hello room')
  })

  it('decodes SENT and SEND_CONFIRMED with matching tags', () => {
    const sent = decodeFrame(new Writer().u8(Resp.Sent).u8(1).u32(0xdeadbeef).u32(4200).toBytes())
    const ack = decodeFrame(new Writer().u8(Push.SendConfirmed).u32(0xdeadbeef).u32(812).toBytes())
    if (sent.code !== Resp.Sent || ack.code !== Push.SendConfirmed) throw new Error('wrong code')
    expect(sent.sent.flood).toBe(true)
    expect(sent.sent.tag).toBe(ack.ack)
    expect(ack.roundTripMs).toBe(812)
  })

  it('decodes trace data with per-hop SNR', () => {
    const f = new Writer()
      .u8(Push.TraceData)
      .u8(0)
      .u8(3)
      .u8(0)
      .u32(77)
      .u32(0)
      .bytes([0xa1, 0xb2, 0xc3])
      .bytes([20, -8 & 0xff, 40])
      .i8(-12)
      .toBytes()
    const d = decodeFrame(f)
    if (d.code !== Push.TraceData) throw new Error('wrong code')
    expect(d.trace.snrs).toEqual([5, -2, 10])
    expect(d.trace.finalSnr).toBe(-3)
    expect(d.trace.pathHashes.map(toHex)).toEqual(['a1', 'b2', 'c3'])
  })

  it('encodes SET_CHANNEL at 50 bytes', () => {
    const b = encode.setChannel(1, 'test', new Uint8Array(16).fill(5))
    expect(b.length).toBe(50)
    expect(b[0]).toBe(32)
    expect(b[1]).toBe(1)
  })

  it('encodes SEND_TXT_MSG layout', () => {
    const b = encode.sendTxtMsg(0, 1, 0x01020304, new Uint8Array(32).fill(0xee), 'hi')
    expect(Array.from(b.subarray(0, 7))).toEqual([2, 0, 1, 4, 3, 2, 1])
    expect(b.length).toBe(1 + 1 + 1 + 4 + 6 + 2)
  })
})

describe('stream framing', () => {
  it('reassembles frames split across chunks and skips junk', () => {
    const got: Uint8Array[] = []
    const fr = new StreamFramer((f) => got.push(f))
    const frame = Uint8Array.of(0x3e, 3, 0, 9, 8, 7)
    fr.push(Uint8Array.of(0x41, 0x42, ...frame.subarray(0, 4)))
    fr.push(frame.subarray(4))
    fr.push(Uint8Array.of(0x3e, 1, 0, 0x0a))
    expect(got.map((g) => Array.from(g))).toEqual([[9, 8, 7], [0x0a]])
  })
  it('wraps outgoing frames with < and length', () => {
    expect(Array.from(StreamFramer.wrap(Uint8Array.of(1, 2)))).toEqual([0x3c, 2, 0, 1, 2])
  })
})

describe('channels', () => {
  it('derives hashtag keys from the documented example', () => {
    expect(toHex(hashtagChannelSecret('#test'))).toBe('9cd8fcf22a47333b591d96a2b848b73f')
    expect(toHex(hashtagChannelSecret('test'))).toBe('9cd8fcf22a47333b591d96a2b848b73f')
  })

  it('decrypts a group text the way the firmware encrypts it', () => {
    const secret = PUBLIC_SECRET
    const plain = new Uint8Array(32)
    const body = new Writer().u32(1700000000).u8(0).utf8('Alice: hello mesh').toBytes()
    plain.set(body)
    const cipher = ecb(secret, { disablePadding: true }).encrypt(plain)
    const key32 = new Uint8Array(32)
    key32.set(secret)
    const mac = hmac(sha256, key32, cipher).subarray(0, 2)
    const out = decryptGroupPayload(secret, Uint8Array.of(...mac, ...cipher))
    expect(out).not.toBeNull()
    const g = parseGroupText(out!)
    expect(g).toMatchObject({ timestamp: 1700000000, sender: 'Alice', text: 'hello mesh' })
    expect(decryptGroupPayload(secret, Uint8Array.of(mac[0] ^ 1, mac[1], ...cipher))).toBeNull()
    expect(channelHash(secret)).toBe(sha256(secret)[0])
  })

  it('splits the sender from channel text, and drops a name with nothing visible in it', () => {
    expect(splitSender('Alice: hello: there')).toEqual({ sender: 'Alice', text: 'hello: there' })
    expect(splitSender('no sender here')).toEqual({ sender: '', text: 'no sender here' })
    expect(splitSender(': from a node with no name')).toEqual({ sender: '', text: 'from a node with no name' })
    expect(splitSender('  : spaces only')).toEqual({ sender: '', text: 'spaces only' })
    expect(splitSender('\u200b: zero-width name')).toEqual({ sender: '', text: 'zero-width name' })
    expect(splitSender(`${'x'.repeat(40)}: too long to be a name`).sender).toBe('')
  })
})

describe('paths and telemetry', () => {
  it('parses and formats paths', () => {
    const p = parsePathString('a1, b2 c3')
    expect(p.pathLen).toBe(3)
    expect(formatPath(p.pathLen, p.path)).toBe('a1 → b2 → c3')
    expect(parsePathString('a1b2,c3d4').pathLen).toBe(0x42)
    expect(() => parsePathString('a1,b2c3')).toThrow()
  })

  it('decodes Cayenne LPP voltage, temperature and GPS', () => {
    const lpp = fromHex('017401a2' + '0267ff38' + '0388' + '052b2c' + 'e6f8a8' + '000064')
    const v = decodeLpp(lpp)
    expect(v[0]).toMatchObject({ name: 'Voltage', value: 4.18 })
    expect(v[1]).toMatchObject({ name: 'Temperature', value: -20 })
    expect(v[2].name).toBe('GPS')
  })

  it('decodes an advert packet', () => {
    const payload = new Writer()
      .bytes(new Uint8Array(32).fill(3))
      .u32(1700000000)
      .bytes(new Uint8Array(64))
      .u8(0x80 | 0x10 | 2)
      .i32(51500000)
      .i32(-120000)
      .utf8('Ridge')
      .toBytes()
    const raw = Uint8Array.of((0 << 6) | (4 << 2) | 1, 0x02, 0xaa, 0xbb, ...payload)
    const p = decodePacket(raw)!
    expect(p.payloadType).toBe(4)
    expect(p.hops.length).toBe(2)
    expect(p.advert).toMatchObject({ type: 2, name: 'Ridge', lat: 51.5, lon: -0.12 })
  })

  it('round-trips utf8', () => {
    expect(utf8('é').length).toBe(2)
  })
})
