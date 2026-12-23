/**
 * Editing a room's pages as its admin, with the room server's console commands (see webpage.ts). Unlike loading a
 * page, these work from anywhere on the mesh: they go the way any console command does.
 */
import { runCli } from './session'
import { parseWebGet, parseWebList, webGetCommand, webListCommand, webPutCommand, webRemoveCommand, type RoomPages } from './webpage'
import {
  DEFAULT_PAGE_LIMITS,
  knownPageLimits,
  notePageLimits,
  parseRoomSettings,
  parseUserList,
  ROOM_SETTINGS_COMMAND,
  roomSetCommand,
  userListCommand,
  userRemoveCommand,
  userSetCommand,
  type ListedRole,
  type PageLimits,
  type RoomSettings,
  type RoomSettingValues,
  type RoomUserList,
} from './roomSettings'

const NO_WEB = "This room doesn't run the web pages firmware."

/** The room has no page at the path asked for. */
export class NoPageError extends Error {}

/** The reason in a room's error reply ("Err - …", or "Error, …" from the commands every node has). */
function failure(reply: string): Error {
  const m = /^Err\s*-\s*(.*)$/is.exec(reply.trim()) ?? /^Error[,:]?\s*(.*)$/is.exec(reply.trim())
  if (m && /^no page at /i.test(m[1])) return new NoPageError(m[1])
  return new Error(m ? `The room said: ${m[1]}` : NO_WEB)
}

const NO_SETTINGS = "This room's firmware has no settings. Update it to manage the room from here."


/** A page as the room serves it now, read chunk by chunk. */
export async function readRoomPage(keyHex: string, path: string, onProgress?: (done: number, total: number) => void): Promise<string> {
  const bodies: string[] = []
  let total = 1
  for (let i = 1; i <= total; i++) {
    const reply = await runCli(keyHex, webGetCommand(i, path))
    const chunk = parseWebGet(reply)
    if (!chunk || chunk.index !== i || (i > 1 && chunk.total !== total)) throw failure(reply)
    total = chunk.total
    bodies.push(chunk.body)
    onProgress?.(i, total)
  }
  return bodies.join('\n')
}

/**
 * Uploads a page, one chunk per command, adding it if the room has none at that path. The room serves it once the last
 * chunk is in, and keeps serving the old one if the upload stops partway. Resolves with the room's last reply.
 */
export async function publishRoomPage(keyHex: string, path: string, chunks: string[], onProgress?: (done: number, total: number) => void): Promise<string> {
  let reply = ''
  for (let i = 0; i < chunks.length; i++) {
    reply = await runCli(keyHex, webPutCommand(i + 1, chunks.length, chunks[i], path))
    if (!/^OK\b/.test(reply.trim())) throw failure(reply)
    onProgress?.(i + 1, chunks.length)
  }
  return reply
}

/** Deletes a page an admin added. A page built into the firmware at that path (always so for `/`) comes back. */
export async function removeRoomPage(keyHex: string, path: string): Promise<void> {
  const reply = await runCli(keyHex, webRemoveCommand(path))
  if (!/^OK\b/.test(reply.trim())) throw failure(reply)
}

/**
 * The room's pages. A room on the first version of the firmware has no web.list and serves only its home page, which
 * an admin can replace: it is listed as such, with room for one.
 */
export async function listRoomPages(keyHex: string): Promise<RoomPages> {
  const reply = await runCli(keyHex, webListCommand(0))
  const list = parseWebList(reply)
  // A room with many pages sends its list in parts, each ending with where the next one starts.
  for (let from = list?.more; list && from !== undefined && from > 0; ) {
    const next = parseWebList(await runCli(keyHex, webListCommand(from)))
    if (!next) break
    list.pages.push(...next.pages)
    from = next.more !== undefined && next.more > from ? next.more : undefined
  }
  if (list) return { stored: list.stored, max: list.max, pages: list.pages }
  if (/^Err - web commands: web\.put, web\.get, web\.reset$/.test(reply.trim())) return { stored: 0, max: 0, pages: [{ path: '/', chunks: 0, bytes: 0, builtIn: false }] }
  throw failure(reply)
}

/** The room's settings, or null for a room whose firmware has none (it keeps 3 full packets a page). */
export async function readRoomSettings(keyHex: string): Promise<RoomSettings | null> {
  const reply = await runCli(keyHex, ROOM_SETTINGS_COMMAND)
  const settings = parseRoomSettings(reply)
  notePageLimits(keyHex, settings ?? DEFAULT_PAGE_LIMITS)
  return settings
}

/** How big a page the room takes: as it last said, or asked now. */
export async function roomPageLimits(keyHex: string): Promise<PageLimits> {
  return knownPageLimits(keyHex) ?? (await readRoomSettings(keyHex)) ?? DEFAULT_PAGE_LIMITS
}

/** Changes some settings, all or none. */
export async function saveRoomSettings(keyHex: string, change: Partial<RoomSettingValues>): Promise<void> {
  const reply = await runCli(keyHex, roomSetCommand(change))
  if (!/^OK\b/.test(reply.trim())) throw /^Err - web commands/.test(reply.trim()) ? new Error(NO_SETTINGS) : failure(reply)
}

/** Everyone the room knows: those on its list, and those logged in with the password or as guests. */
export async function listRoomUsers(keyHex: string): Promise<RoomUserList> {
  const reply = await runCli(keyHex, userListCommand(0))
  const list = parseUserList(reply)
  if (!list) throw /^Err - user commands/.test(reply.trim()) || !/^Err\b/.test(reply.trim()) ? new Error(NO_SETTINGS) : failure(reply)
  // A room with many users sends its list in parts, each ending with where the next one starts.
  for (let from = list.more; from !== undefined && from > 0; ) {
    const next = parseUserList(await runCli(keyHex, userListCommand(from)))
    if (!next) break
    list.users.push(...next.users)
    from = next.more !== undefined && next.more > from ? next.more : undefined
  }
  delete list.more
  return list
}

/** Puts someone on the room's list: by their whole key (64 hex digits) to add anyone, or the start of it. */
export async function setRoomUser(keyHex: string, role: ListedRole, key: string): Promise<void> {
  const reply = await runCli(keyHex, userSetCommand(role, key))
  if (!/^OK\b/.test(reply.trim())) throw failure(reply)
}

/** Takes someone off the room's list. One it doesn't know is gone already (the first reply may have been lost). */
export async function removeRoomUser(keyHex: string, key: string): Promise<void> {
  const reply = await runCli(keyHex, userRemoveCommand(key))
  if (!/^OK\b/.test(reply.trim()) && !/no one with that key/.test(reply)) throw failure(reply)
}

/** The room password: what members log in with. Empty when the room has none. */
export async function readRoomPassword(keyHex: string): Promise<string> {
  const reply = await runCli(keyHex, 'get guest.password')
  const m = /^> ?(.*)$/s.exec(reply.trim())
  if (!m) throw failure(reply)
  return m[1]
}

/** Changes the room password. Everyone who logged in with the old one is logged out; those on the list stay. */
export async function setRoomPassword(keyHex: string, password: string): Promise<void> {
  const reply = await runCli(keyHex, `set guest.password ${password}`)
  if (!/^OK\b/.test(reply.trim())) throw failure(reply)
}

/** Changes the admin password. Admins on the list stay admins. */
export async function setAdminPassword(keyHex: string, password: string): Promise<void> {
  const reply = await runCli(keyHex, `password ${password}`)
  if (!/^password now: /.test(reply.trim())) throw failure(reply)
}
