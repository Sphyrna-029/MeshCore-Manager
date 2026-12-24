import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { MailBox, MailFlags } from '@/lib/mail'
import { useMailSeen } from './mailSeen'

interface MailBoxes {
  /** By conversation: read marks, stars and the trash for that room's mail. */
  rooms: Record<string, MailBox>
}

/** What this device keeps about each room's mail. None of it goes to the room. */
export const useMailBox = create<MailBoxes>()(persist(() => ({ rooms: {} }), { name: 'meshcore-mail-box', version: 1 }))

/** A room's box, or a new one in which what the mail view had shown before read marks counts as read. */
export function mailBoxOf(box: MailBox | undefined, convKey: string): MailBox {
  return box ?? { baseline: useMailSeen.getState().rooms[convKey] ?? 0, flags: {} }
}

/** Changes the flags of some of a room's messages. A flag set to undefined is dropped. */
export function flagMail(convKey: string, keys: string[], patch: Partial<Record<keyof MailFlags, MailFlags[keyof MailFlags] | undefined>>) {
  if (!keys.length) return
  useMailBox.setState((s) => {
    const box = mailBoxOf(s.rooms[convKey], convKey)
    const flags = { ...box.flags }
    for (const key of keys) {
      const next: Record<string, unknown> = { ...flags[key], ...patch }
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
      if (Object.keys(next).length) flags[key] = next as MailFlags
      else delete flags[key]
    }
    return { rooms: { ...s.rooms, [convKey]: { ...box, flags } } }
  })
}
