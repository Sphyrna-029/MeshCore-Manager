import { fromHex, toHex } from './meshcore/bytes'

// meshcore:// links, as used by the official app's QR codes (docs/qr_codes.md).

export type MeshUri =
  | { kind: 'channel'; name: string; secret: Uint8Array; regionScope?: string }
  | { kind: 'contact'; name: string; publicKey: Uint8Array; type: number }

export function parseMeshUri(text: string): MeshUri | null {
  let u: URL
  try {
    u = new URL(text.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'meshcore:') return null
  // new URL('meshcore://channel/add?...') puts "channel" in host and "/add" in pathname.
  const route = `${u.hostname}${u.pathname}`.replace(/\/+$/, '')
  const p = u.searchParams
  try {
    if (route === 'channel/add') {
      const secret = fromHex(p.get('secret') ?? '')
      if (secret.length !== 16) return null
      return { kind: 'channel', name: p.get('name') ?? 'Channel', secret, regionScope: p.get('region_scope') ?? undefined }
    }
    if (route === 'contact/add') {
      const publicKey = fromHex(p.get('public_key') ?? '')
      if (publicKey.length !== 32) return null
      return { kind: 'contact', name: p.get('name') ?? 'Contact', publicKey, type: Number(p.get('type') ?? 1) || 1 }
    }
  } catch {
    return null
  }
  return null
}

export function channelUri(name: string, secret: Uint8Array): string {
  return `meshcore://channel/add?name=${encodeURIComponent(name)}&secret=${toHex(secret)}`
}

export function contactUri(name: string, publicKey: Uint8Array, type: number): string {
  return `meshcore://contact/add?name=${encodeURIComponent(name)}&public_key=${toHex(publicKey)}&type=${type}`
}
