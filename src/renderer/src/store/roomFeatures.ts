import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RoomFeatures } from '@/lib/roomFeatures'

interface Features {
  /** By the room's key in hex: what it last said it has on. */
  rooms: Record<string, RoomFeatures & { at: number }>
}

/** What each web room has on, asked at each login. Kept, so offline mode shows the same tabs. */
export const useRoomFeatures = create<Features>()(persist(() => ({ rooms: {} }), { name: 'meshcore-room-features', version: 1 }))

export function noteRoomFeatures(keyHex: string, f: RoomFeatures) {
  useRoomFeatures.setState((s) => ({ rooms: { ...s.rooms, [keyHex]: { ...f, at: Date.now() } } }))
}
