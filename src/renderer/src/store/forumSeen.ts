import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** The topics kept per room: the most recently seen, so the store doesn't grow without end. */
const TOPICS_KEPT = 300

/** A room's topics: the time of the latest post seen in each, by topic id (the room's clock, in seconds). */
export type SeenTopics = Record<number, number>

interface ForumSeen {
  rooms: Record<string, SeenTopics>
}

/**
 * What has been read in each room's forum, by conversation: a topic is unread when its latest post is newer than the
 * latest one seen on its pages here. Kept on this device; the room knows nothing of it, so it costs no airtime.
 */
export const useForumSeen = create<ForumSeen>()(persist(() => ({ rooms: {} }), { name: 'meshcore-forum-seen', version: 1 }))

/** Notes that a topic's posts up to that time have been seen. */
export function markSeen(convKey: string, topic: number, time: number) {
  const seen = useForumSeen.getState().rooms[convKey] ?? {}
  if (!time || time <= (seen[topic] ?? 0)) return
  let next: SeenTopics = { ...seen, [topic]: time }
  const ids = Object.keys(next)
  if (ids.length > TOPICS_KEPT) {
    const kept = ids.sort((a, b) => next[Number(b)] - next[Number(a)]).slice(0, TOPICS_KEPT)
    next = Object.fromEntries(kept.map((id) => [id, next[Number(id)]]))
  }
  useForumSeen.setState((s) => ({ rooms: { ...s.rooms, [convKey]: next } }))
}

/** Whether a topic, last active at that time, has posts not seen here. */
export const isUnread = (seen: SeenTopics | undefined, topic: number, last: number) => last > (seen?.[topic] ?? 0)
