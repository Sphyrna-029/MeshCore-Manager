import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface MailSeen {
  /** By conversation: when the newest message for you that the mail view has shown came here (ms). */
  rooms: Record<string, number>
}

/** What each room's mail view has shown, so new mail can be marked. Kept on this device. */
export const useMailSeen = create<MailSeen>()(persist(() => ({ rooms: {} }), { name: 'meshcore-mail-seen', version: 1 }))

export function markMailSeen(convKey: string, at: number) {
  if (at <= (useMailSeen.getState().rooms[convKey] ?? 0)) return
  useMailSeen.setState((s) => ({ rooms: { ...s.rooms, [convKey]: at } }))
}
