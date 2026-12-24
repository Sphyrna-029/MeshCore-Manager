/**
 * What a web room has on, as it says when asked (REQ_TYPE_GET_WEB_FEATURES, 0x57): an admin can turn its chat, pages,
 * forum and mail off. Rooms on other firmware don't answer, and the app goes on as it did before there were switches.
 */

export interface RoomFeatures {
  chat: boolean
  pages: boolean
  forum: boolean
  mail: boolean
}

/** The room's answer: a version byte (1), then one bit for each feature that is on. Null for anything else. */
export function parseRoomFeatures(data: Uint8Array): RoomFeatures | null {
  if (data.length < 2 || data[0] < 1) return null
  const f = data[1]
  return { chat: !!(f & 1), pages: !!(f & 2), forum: !!(f & 4), mail: !!(f & 8) }
}

export type RoomView = 'page' | 'chat' | 'mail'

/**
 * The views a room's conversation offers. Without features (a room that hasn't said): pages and chat, and mail once the
 * room has served a page (a room without the firmware would post mail to its chat) or given us mail. An admin keeps the
 * page view with pages and forum off, to set them up and to reach the settings; mail we have stays readable.
 */
export function roomViews(f: RoomFeatures | undefined, o: { isAdmin: boolean; hasPages: boolean; hasMail: boolean }): RoomView[] {
  if (!f) return o.hasPages || o.hasMail ? ['page', 'chat', 'mail'] : ['page', 'chat']
  const views: RoomView[] = []
  if (f.pages || f.forum || o.isAdmin) views.push('page')
  if (f.chat) views.push('chat')
  if (f.mail || o.hasMail) views.push('mail')
  return views
}
