import { db } from './db'
import { toHex } from './meshcore/bytes'
import { AdvType } from './meshcore/constants'
import type { Contact, LoginResult } from './meshcore/types'
import { parseRoomFeatures } from './roomFeatures'
import { noteCliLogin, requireClient } from './session'
import { useMesh } from '@/store/mesh'
import { noteRoomFeatures } from '@/store/roomFeatures'

export async function savedPassword(contact: Contact): Promise<string | undefined> {
  const deviceKey = useMesh.getState().deviceKey
  if (!deviceKey) return undefined
  return (await db.auth.get([deviceKey, toHex(contact.publicKey)]))?.password
}

/** Changes the password remembered for a node, if there is one (after an admin changed it on the node). */
export async function updateSavedPassword(contact: Contact, password: string) {
  const deviceKey = useMesh.getState().deviceKey
  const key = toHex(contact.publicKey)
  if (deviceKey && (await db.auth.get([deviceKey, key]))) await db.auth.put({ deviceKey, key, password })
}

/** Log in to a repeater, room server or sensor. Remembers the password when asked. */
export async function loginTo(contact: Contact, password: string, remember: boolean): Promise<LoginResult> {
  const res = await requireClient().login(contact.publicKey, password)
  const key = toHex(contact.publicKey)
  const deviceKey = useMesh.getState().deviceKey!
  if (res.success) {
    noteCliLogin(key)
    useMesh.getState().set({ logins: { ...useMesh.getState().logins, [key]: { ...res, at: Date.now() } } })
    if (remember) await db.auth.put({ deviceKey, key, password })
    else await db.auth.delete([deviceKey, key])
    if (contact.type === AdvType.Room) void askRoomFeatures(contact)
  }
  return res
}

/**
 * Asks a room which of its features are on, and keeps the answer. A room on other firmware doesn't answer: what was known
 * stays, which is nothing for such a room. One small request and answer, after each login.
 */
export async function askRoomFeatures(contact: Contact) {
  try {
    const f = parseRoomFeatures(await requireClient().getWebFeatures(contact.publicKey))
    if (f) noteRoomFeatures(toHex(contact.publicKey), f)
  } catch {
    // No answer: older firmware, or out of range for now.
  }
}

export async function logoutFrom(contact: Contact) {
  await requireClient().logout(contact.publicKey).catch(() => {})
  const { [toHex(contact.publicKey)]: _gone, ...rest } = useMesh.getState().logins
  useMesh.getState().set({ logins: rest })
}

export const roleName = (r: LoginResult) =>
  r.isAdmin ? 'Admin' : r.aclPermissions !== undefined ? ['Guest', 'Read only', 'Read/write', 'Admin'][r.aclPermissions & 3] : 'Guest'
