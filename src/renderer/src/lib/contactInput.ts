/** Recognises what was pasted into "Add contact": a contact link, a public key, a signed advert or a channel link. */
import { fromHex } from './meshcore/bytes'
import { PayloadType } from './meshcore/constants'
import { decodePacket } from './meshcore/packet'
import { parseMeshUri } from './uri'

export type ContactInput =
  | { kind: 'empty' }
  | { kind: 'link'; publicKey: Uint8Array; name: string; type: number }
  | { kind: 'key'; publicKey: Uint8Array }
  | { kind: 'advert'; bytes: Uint8Array; publicKey: Uint8Array; name: string; type: number; lat?: number; lon?: number }
  | { kind: 'channel'; name: string; secret: Uint8Array }
  | { kind: 'invalid'; reason: string }

const invalid = (reason: string): ContactInput => ({ kind: 'invalid', reason })

export function readContactInput(text: string): ContactInput {
  const t = text.trim()
  if (!t) return { kind: 'empty' }

  if (/^meshcore:\/\/(contact|channel)\//i.test(t)) {
    const u = parseMeshUri(t)
    if (u?.kind === 'contact') return { kind: 'link', publicKey: u.publicKey, name: u.name, type: u.type }
    if (u?.kind === 'channel') return { kind: 'channel', name: u.name, secret: u.secret }
    return invalid('This link is incomplete. Copy the whole link and try again.')
  }

  // Keys and adverts are hex. Allow the spaces, colons and dashes of a key copied in groups, and the "meshcore://" an
  // advert is sometimes shared with.
  const hex = t.replace(/^meshcore:\/\/?/i, '').replace(/^0x/i, '').replace(/[\s:-]/g, '')
  if (!/^[0-9a-f]+$/i.test(hex)) return invalid('Paste a contact link, a public key or a signed advert.')
  if (hex.length < 64) return invalid(`A public key is 64 hex characters. This has ${hex.length}.`)
  if (hex.length === 64) {
    const publicKey = fromHex(hex)
    if (publicKey.every((b) => b === 0)) return invalid('That key is all zeros.')
    return { kind: 'key', publicKey }
  }
  if (hex.length % 2 === 0) {
    const bytes = fromHex(hex)
    const p = decodePacket(bytes)
    if (p?.payloadType === PayloadType.Advert && p.advert) {
      const { publicKey, name = '', type, lat, lon } = p.advert
      return { kind: 'advert', bytes, publicKey, name, type, lat, lon }
    }
  }
  return invalid("This is too long for a public key (64 hex characters) and isn't a signed advert.")
}
