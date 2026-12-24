/**
 * A web room's settings and users, as its admin manages them with the room server's console commands: `web.cfg` and
 * `web.set` for who may read and how big pages are, `user.list`, `user.set` and `user.rm` for the room's list of users.
 */

/** Off, or on for members only or for anyone (guests too). Rooms from before features could be off never say 'off'. */
export type Who = 'off' | 'members' | 'anyone'

/** What `web.set` can change. */
export interface RoomSettingValues {
  /** Whether the pages, the forum and the chat are on, and if guests (people without the password) may read them. */
  pages: Who
  forum: Who
  chat: Who
  /** Most packets in a page an admin adds. */
  chunks: number
  /** Most bytes of text in such a packet, its header line included. */
  size: number
  /** Sends of each packet to a reader before the room gives up. */
  tries: number
  /** Milliseconds between a packet's ACK and the next packet. */
  gap: number
  /** Forum posts an hour for anyone but an admin; 0 for no limit. */
  rate: number
  /** Whether the room takes mail, on firmware that can turn it off. */
  mailbox?: 'on' | 'off'
}

export interface RoomSettings extends RoomSettingValues {
  /** The most `chunks` can be. */
  maxChunks: number
  /** Pages admins added, and how many the room keeps. */
  stored: number
  maxPages: number
  /** The room's file space in KB, on boards that say. */
  flash?: { used: number; total: number }
  /** Messages waiting in the room's mailbox, on firmware that has one. */
  mail?: number
}

export const ROOM_SETTINGS_COMMAND = 'web.cfg'

/** The packet size range, in bytes: a packet's text is at most 155 bytes. */
export const PACKET_SIZE_MIN = 80
export const PACKET_SIZE_MAX = 155
export const TRIES_MAX = 5
export const GAP_MAX = 5000
export const RATE_MAX = 60

/** A room's page limits before it had settings: 3 full packets. */
export const DEFAULT_PAGE_LIMITS: PageLimits = { chunks: 3, size: PACKET_SIZE_MAX }

export interface PageLimits {
  chunks: number
  size: number
}

/** A room's reply to `web.cfg`. Null for anything else, such as a room on firmware without settings. */
export function parseRoomSettings(reply: string): RoomSettings | null {
  const fields = new Map<string, string>()
  for (const word of reply.trim().split(/\s+/)) {
    const m = /^([a-z_]+)=(\S+)$/.exec(word)
    if (m) fields.set(m[1], m[2])
  }
  const who = (k: string): Who | null => {
    const v = fields.get(k)
    return v === 'anyone' || v === 'members' || v === 'off' ? v : null
  }
  const num = (k: string): number | null => (/^\d+$/.test(fields.get(k) ?? '') ? Number(fields.get(k)) : null)
  const pair = (k: string) => /^(\d+)\/(\d+)$/.exec(fields.get(k) ?? '')
  const pages = who('pages')
  const forum = who('forum')
  const chat = who('chat')
  const values = { chunks: num('chunks'), size: num('size'), tries: num('tries'), gap: num('gap'), rate: num('rate') }
  const maxChunks = num('max_chunks')
  const stored = pair('stored')
  if (!pages || !forum || !chat || maxChunks === null || !stored || Object.values(values).some((v) => v === null)) return null
  const flash = pair('flash')
  const mail = num('mail')
  const mailbox = fields.get('mailbox')
  return {
    pages,
    forum,
    chat,
    ...(values as Record<keyof typeof values, number>),
    maxChunks,
    stored: Number(stored[1]),
    maxPages: Number(stored[2]),
    ...(flash && { flash: { used: Number(flash[1]), total: Number(flash[2]) } }),
    ...(mail !== null && { mail }),
    ...((mailbox === 'on' || mailbox === 'off') && { mailbox }),
  }
}

const SETTING_KEYS = ['pages', 'forum', 'chat', 'mailbox', 'chunks', 'size', 'tries', 'gap', 'rate'] as const

/** The settings that differ between `from` and `to`. */
export function changedSettings(from: RoomSettingValues, to: RoomSettingValues): Partial<RoomSettingValues> {
  const out: Partial<Record<keyof RoomSettingValues, unknown>> = {}
  for (const k of SETTING_KEYS) if (from[k] !== to[k]) out[k] = to[k]
  return out as Partial<RoomSettingValues>
}

/** One `web.set` command for some settings: the room takes them all or none. */
export function roomSetCommand(change: Partial<RoomSettingValues>): string {
  return `web.set ${SETTING_KEYS.filter((k) => change[k] !== undefined).map((k) => `${k}=${change[k]}`).join(' ')}`
}

/** Why a value can't be saved, or null. */
export function settingProblem(key: keyof RoomSettingValues, value: number, maxChunks: number): string | null {
  const ranges: Partial<Record<keyof RoomSettingValues, [number, number]>> = {
    chunks: [1, maxChunks],
    size: [PACKET_SIZE_MIN, PACKET_SIZE_MAX],
    tries: [1, TRIES_MAX],
    gap: [0, GAP_MAX],
    rate: [0, RATE_MAX],
  }
  const r = ranges[key]
  if (!r) return null
  return Number.isInteger(value) && value >= r[0] && value <= r[1] ? null : `${r[0]} to ${r[1]}`
}

// ---------------------------------------------------------------------------
// Users

/** Roles an admin gives; `guest` is someone logged in without the password, never on the list. */
export type UserRole = 'admin' | 'member' | 'read' | 'blocked' | 'guest'
export type ListedRole = Exclude<UserRole, 'guest'>

export interface RoomUser {
  /** The first 4 bytes of their key, in hex. */
  key: string
  role: UserRole
  /** On the room's list: kept, and let in by their key. Otherwise logged in with the room password, or as a guest. */
  listed: boolean
  /** Minutes since the room last heard them; null for not since it started. */
  seenMinutes: number | null
}

export interface RoomUserList {
  /** People the room knows, and the places it has. */
  count: number
  max: number
  users: RoomUser[]
  /** The list goes on: ask for it again from this user. */
  more?: number
}

const ROLE_BY_LETTER: Record<string, UserRole> = { a: 'admin', m: 'member', r: 'read', b: 'blocked', g: 'guest' }

export const userListCommand = (from = 0) => (from ? `user.list ${from}` : 'user.list')
export const userSetCommand = (role: ListedRole, key: string) => `user.set ${role} ${key.toLowerCase()}`
export const userRemoveCommand = (key: string) => `user.rm ${key.toLowerCase()}`

/** A room's reply to `user.list`. Null for anything else. */
export function parseUserList(reply: string): RoomUserList | null {
  const [head, ...lines] = reply.trim().split('\n')
  const m = /^(\d+)\/(\d+)$/.exec(head.trim())
  if (!m) return null
  const users: RoomUser[] = []
  let more: number | undefined
  for (const line of lines) {
    const u = /^([AMRBamrbg])([0-9a-f]{8}) (\d+|-)$/.exec(line.trim())
    if (u) {
      users.push({
        key: u[2],
        role: ROLE_BY_LETTER[u[1].toLowerCase()],
        listed: u[1] === u[1].toUpperCase(),
        seenMinutes: u[3] === '-' ? null : Number(u[3]),
      })
    }
    const k = /^more (\d+)$/.exec(line.trim())
    if (k) more = Number(k[1])
  }
  return { count: Number(m[1]), max: Number(m[2]), users, ...(more !== undefined && { more }) }
}

export const ROLE_LABEL: Record<UserRole, string> = {
  admin: 'Admin',
  member: 'Member',
  read: 'Read only',
  blocked: 'Blocked',
  guest: 'Guest',
}

export const ROLE_HINT: Record<ListedRole, string> = {
  admin: 'Everything, including these settings',
  member: 'Reads and posts, without the password',
  read: 'Reads everything, posts nothing',
  blocked: "Can't log in, even with the password",
}

// ---------------------------------------------------------------------------
// Page limits, for the page editor: remembered per room once read

const limits = new Map<string, PageLimits>()

export const knownPageLimits = (keyHex: string): PageLimits | undefined => limits.get(keyHex)
export function notePageLimits(keyHex: string, l: PageLimits) {
  limits.set(keyHex, { chunks: l.chunks, size: l.size })
}
