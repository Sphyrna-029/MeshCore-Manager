import Dexie, { type EntityTable } from 'dexie'

export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'failed'

/** One copy of a message heard in the RX log: the repeaters it passed (hex key prefixes, first relay first). */
export interface HeardPath {
  /** Comma-separated hop prefixes; empty when heard straight from the sender. */
  hops: string
  /** SNR of the last leg, into this radio. */
  snr: number
  at: number
}

export interface StoredMessage {
  id?: number
  /** Our identity (companion public key, hex): history is kept per radio identity. */
  deviceKey: string
  /** `c:<pubkey hex>` direct/room chat, `ch:<secret hex>` channel, `cli:<pubkey hex>` repeater console. */
  convKey: string
  direction: 'in' | 'out'
  text: string
  senderName?: string
  /** Hex key prefix of the author (room server posts) or sender. */
  senderKey?: string
  senderTimestamp: number
  receivedAt: number
  snr?: number
  pathLen?: number
  txtType?: number
  status?: MessageStatus
  ackTag?: number
  attempt?: number
  flood?: boolean
  roundTripMs?: number
  /** Channel messages we sent: how many times we heard a repeater relay it. */
  repeats?: number
  /** Copies heard while the app was connected: for received messages the routes they came by, for our channel
   * messages the relays heard. Not set for messages synced later, or ones that came along a stored (direct) route. */
  paths?: HeardPath[]
  mentionsMe?: boolean
  /** The message this one replied to, as shown on this computer. Over the air a reply is just text with an @mention. */
  replyTo?: ReplyRef
  /** Sent by an auto reply rule. */
  auto?: boolean
  dedupe: string
}

export interface ReplyRef {
  /** The original's id here, to scroll to it. */
  id?: number
  /** The name it was sent under, which the @mention uses. */
  sender: string
  /** The start of its text. */
  text: string
}

export interface ConversationState {
  deviceKey: string
  convKey: string
  title?: string
  unread: number
  mentions: number
  lastMessageAt: number
  lastPreview?: string
  lastReadAt: number
  draft?: string
  muted?: boolean
  /** A channel marked as an emergency channel on this computer: its messages alert in red, whatever the notification
   * settings, and stay on screen until the chat is opened. Never muted. */
  emergency?: boolean
  /** A room's view: its web page or its chat. Unset: the page once the room has sent one, else the chat. */
  roomView?: 'page' | 'chat' | 'mail'
}

export interface CachedContact {
  deviceKey: string
  key: string
  name: string
  type: number
  flags: number
  outPathLen: number
  outPath: string
  lastAdvert: number
  lat: number
  lon: number
  lastMod: number
  /** Local time we last heard an advert from this node. */
  lastHeardAt?: number
}

/** Your own nickname and notes for a node. Kept on this computer only, shared by every radio you connect. */
export interface ContactNote {
  /** Full public key, hex. */
  key: string
  nickname?: string
  note?: string
  updatedAt: number
}

/**
 * One place a tracked node was seen. Fixes within a few metres of the last one extend it (`until`) rather than adding
 * a new point, so a node standing still stays one point. Kept on this computer only, shared by every radio.
 */
export interface TrackPoint {
  id?: number
  /** The node's full public key, hex. */
  key: string
  /** When it was first seen here (local time, ms). */
  at: number
  /** When it was last seen here. */
  until: number
  lat: number
  lon: number
  /** Where the position came from: the node's advert, or a telemetry request. */
  source: 'advert' | 'telemetry'
}

/** One value in a telemetry reading: an LPP channel and type, and the number it carried. */
export interface SensorValue {
  channel: number
  type: number
  value: number
}

/** The numbers one telemetry reply carried, for graphing. Kept on this computer only, shared by every radio. */
export interface TelemetryReading {
  id?: number
  /** The node's full public key, hex. */
  key: string
  /** When the reply came (local time, ms). */
  at: number
  values: SensorValue[]
}

export interface RemoteAuth {
  deviceKey: string
  key: string
  password: string
}

class MeshDb extends Dexie {
  messages!: EntityTable<StoredMessage, 'id'>
  conversations!: Dexie.Table<ConversationState, [string, string]>
  contacts!: Dexie.Table<CachedContact, [string, string]>
  auth!: Dexie.Table<RemoteAuth, [string, string]>
  notes!: Dexie.Table<ContactNote, string>
  trackPoints!: EntityTable<TrackPoint, 'id'>
  telemetry!: EntityTable<TelemetryReading, 'id'>

  constructor() {
    // Named after the app's first name, MeshCore Desktop. Renaming the database would lose everyone's saved history.
    super('meshcore-desktop')
    this.version(1).stores({
      messages: '++id, &dedupe, [deviceKey+convKey+receivedAt], [deviceKey+ackTag], [deviceKey+direction+receivedAt]',
      conversations: '[deviceKey+convKey], deviceKey, [deviceKey+lastMessageAt]',
      contacts: '[deviceKey+key], deviceKey',
      auth: '[deviceKey+key]',
    })
    this.version(2).stores({ notes: 'key' })
    this.version(3).stores({ trackPoints: '++id, key, [key+at]' })
    this.version(4).stores({ telemetry: '++id, key, [key+at]' })
  }
}

export const db = new MeshDb()

/** Insert unless an identical message is already stored. Returns the new id, or null for a duplicate. */
export async function addMessage(m: StoredMessage): Promise<number | null> {
  try {
    return (await db.messages.add(m)) as number
  } catch (e) {
    if (e instanceof Dexie.ConstraintError || (e as Error)?.name === 'ConstraintError') return null
    throw e
  }
}

export async function touchConversation(
  deviceKey: string,
  convKey: string,
  patch: (prev: ConversationState) => Partial<ConversationState>,
) {
  await db.transaction('rw', db.conversations, async () => {
    const prev = (await db.conversations.get([deviceKey, convKey])) ?? {
      deviceKey,
      convKey,
      unread: 0,
      mentions: 0,
      lastMessageAt: 0,
      lastReadAt: 0,
    }
    await db.conversations.put({ ...prev, ...patch(prev) })
  })
}

export function fnv1a(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}
