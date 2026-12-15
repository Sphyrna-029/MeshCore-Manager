import { ecb } from '@noble/ciphers/aes.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { utf8, fromUtf8, bytesEqual, fromHex } from './bytes'

export { sha256 }

export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n))
}

/** Hashtag channels use the first 16 bytes of sha256("#name") as the key. Names are case-sensitive. */
export function hashtagChannelSecret(name: string): Uint8Array {
  const tag = name.startsWith('#') ? name : `#${name}`
  return sha256(utf8(tag)).slice(0, 16)
}

/** Region (flood scope) transport key: sha256("#region"), first 16 bytes used on the wire. */
export function regionScopeKey(region: string): Uint8Array {
  const tag = region.startsWith('#') ? region : `#${region}`
  return sha256(utf8(tag)).slice(0, 16)
}

/** First byte of sha256(secret) identifies the channel on air. */
export function channelHash(secret: Uint8Array): number {
  return sha256(secret.subarray(0, 16))[0]
}

/**
 * Decrypt a GRP_TXT / GRP_DATA payload body (after the channel hash byte): 2-byte MAC + AES-128-ECB ciphertext.
 * MAC is HMAC-SHA256 keyed with the 32-byte (zero padded) secret, truncated to 2 bytes.
 */
export function decryptGroupPayload(secret16: Uint8Array, macAndCipher: Uint8Array): Uint8Array | null {
  if (macAndCipher.length <= 2) return null
  const mac = macAndCipher.subarray(0, 2)
  const cipher = macAndCipher.subarray(2)
  if (cipher.length % 16 !== 0) return null
  const key32 = new Uint8Array(32)
  key32.set(secret16.subarray(0, 16))
  const expected = hmac(sha256, key32, cipher).subarray(0, 2)
  if (!bytesEqual(mac, expected)) return null
  return ecb(secret16.subarray(0, 16), { disablePadding: true }).decrypt(cipher)
}

export interface GroupText {
  timestamp: number
  txtType: number
  sender: string
  text: string
}

export function parseGroupText(plain: Uint8Array): GroupText {
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength)
  const timestamp = view.getUint32(0, true)
  const flags = plain[4]
  let body = plain.subarray(5)
  const nul = body.indexOf(0)
  if (nul !== -1) body = body.subarray(0, nul)
  const full = fromUtf8(body)
  const { sender, text } = splitSender(full)
  return { timestamp, txtType: flags >> 2, sender, text }
}

/** Channel text is "<sender>: <message>". A node with no name sends ": <message>"; its sender comes back empty. */
export function splitSender(full: string): { sender: string; text: string } {
  const i = full.indexOf(': ')
  if (i < 0 || i > 32) return { sender: '', text: full }
  const sender = full.slice(0, i)
  // A name with nothing visible in it (spaces, zero-width characters) is no name.
  return { sender: /[^\s\p{Cf}]/u.test(sender) ? sender : '', text: full.slice(i + 2) }
}

export const PUBLIC_SECRET = fromHex('8b3387e9c5cdea6ac9e5edbaa115cd72')
