import { create } from 'zustand'
import { goBack, sameTrail, type PageTrail } from '@/lib/pageTrail'

interface PageTrails {
  /** Each room's page history this session, by conversation, so it outlives the page view. */
  rooms: Record<string, PageTrail>
  /** The room whose page view is on screen, for the phone's back button. */
  showing: string | null
  /** Rooms being read in offline mode this session: not logged in, showing what's saved here. */
  offline: Record<string, true>
}

export const usePageTrails = create<PageTrails>()(() => ({ rooms: {}, showing: null, offline: {} }))

/** Turns a room's offline mode on or off. */
export function setOffline(convKey: string, on: boolean) {
  usePageTrails.setState((s) => {
    const { [convKey]: _was, ...rest } = s.offline
    return { offline: on ? { ...rest, [convKey]: true } : rest }
  })
}

/** Keeps a room's trail, unless it is unchanged. */
export function keepTrail(convKey: string, trail: PageTrail) {
  if (sameTrail(usePageTrails.getState().rooms[convKey], trail)) return
  usePageTrails.setState((s) => ({ rooms: { ...s.rooms, [convKey]: trail } }))
}

/** True when the page on screen has one to go back to. */
export function canGoBackAPage(): boolean {
  const { showing, rooms } = usePageTrails.getState()
  return !!showing && (rooms[showing]?.back.length ?? 0) > 0
}

/** Goes back a page in the page view on screen. */
export function goBackAPage() {
  const { showing, rooms } = usePageTrails.getState()
  const trail = showing ? rooms[showing] : undefined
  if (showing && trail) keepTrail(showing, goBack(trail, Date.now()))
}
