import { useEffect, useMemo } from 'react'
import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { useConversations } from '@/hooks/useConversations'
import { bubblesAt, placeMessages, type Bubble, type MapMessage } from '@/lib/chatMap'
import { db, type TrackPoint } from '@/lib/db'
import type { Contact } from '@/lib/meshcore/types'
import { channelConv, isEmptyChannel } from '@/lib/session'
import { useBlockFilter } from '@/store/blocks'
import { setChatMapConv, useChatMap } from '@/store/chatMap'
import { useMesh } from '@/store/mesh'
import { displayName, senderName, useNotes } from '@/store/notes'
import { useUi } from '@/store/ui'

/** The newest messages of the conversation shown. */
const LIMIT = 100

export interface ChatConvOption {
  convKey: string
  title: string
  at: number
}

export interface ChatMapData {
  /** The conversation shown, or null when there is none. */
  convKey: string | null
  options: ChatConvOption[]
  /** Oldest first. */
  messages: MapMessage[]
  /** Index of the message the map shows the conversation as of. */
  cursor: number
  /** Following the newest message, rather than showing the conversation as of an earlier one. */
  following: boolean
  bubbles: Bubble[]
  nameOf: (m: MapMessage) => string
}

/** The conversation chosen for the map, its messages placed where their senders were, and the bubbles to draw. */
export function useChatMapData(on: boolean, tracks: Record<string, TrackPoint[]>): ChatMapData {
  const deviceKey = useMesh((s) => s.deviceKey)
  const contacts = useMesh((s) => s.contacts)
  const discovered = useMesh((s) => s.discovered)
  const channels = useMesh((s) => s.channels)
  const selfInfo = useMesh((s) => s.selfInfo)
  const notes = useNotes((s) => s.notes)
  const convs = useConversations()
  const activeConv = useUi((s) => s.activeConv)
  const chosen = useChatMap((s) => s.convKey)
  const selected = useChatMap((s) => s.selected)
  const blockFilter = useBlockFilter()

  const options = useMemo(() => {
    const byKey = new Map(convs.map((c) => [c.convKey, c]))
    const out: ChatConvOption[] = []
    for (const ch of channels) {
      if (isEmptyChannel(ch)) continue
      const convKey = channelConv(ch.secret)
      out.push({ convKey, title: ch.name || `Channel ${ch.index}`, at: byKey.get(convKey)?.lastMessageAt ?? 0 })
    }
    for (const c of convs) {
      if (!c.convKey.startsWith('c:') || !c.lastMessageAt) continue
      const id = c.convKey.slice(2)
      const contact = contacts[id]
      out.push({ convKey: c.convKey, title: contact ? displayName(id, contact.name, notes) : (c.title ?? `Unknown ${id.slice(0, 8)}`), at: c.lastMessageAt })
    }
    return out.sort((a, b) => b.at - a.at)
  }, [convs, channels, contacts, notes])

  const has = (k: string | null) => !!k && options.some((o) => o.convKey === k)
  const convKey = has(chosen) ? chosen : has(activeConv) ? activeConv : (options[0]?.convKey ?? null)
  // Keep to the conversation first shown (the one open in Chats, else the most recent) until another is picked, rather
  // than jumping to whichever gets the next message.
  useEffect(() => {
    if (on && convKey && convKey !== chosen) setChatMapConv(convKey)
  }, [on, convKey, chosen])

  const rows =
    useLiveQuery(
      () =>
        on && deviceKey && convKey
          ? db.messages
              .where('[deviceKey+convKey+receivedAt]')
              .between([deviceKey, convKey, Dexie.minKey], [deviceKey, convKey, Dexie.maxKey])
              .reverse()
              .limit(LIMIT)
              .toArray()
              .then((r) => r.reverse())
          : [],
      [on, deviceKey, convKey],
    ) ?? []

  // Not worked out while chat is off the map: a busy mesh changes these every few seconds.
  const nodes = useMemo(() => {
    const all: Record<string, Contact> = {}
    if (!on) return all
    for (const [k, d] of Object.entries(discovered)) all[k] = d.contact
    return Object.assign(all, contacts)
  }, [on, contacts, discovered])

  const messages = useMemo(() => {
    if (!convKey) return []
    // Channel and room posts from blocked senders stay hidden here too.
    const shown = blockFilter
      ? rows.filter((m) => m.direction === 'out' || !(convKey.startsWith('ch:') ? blockFilter.sender(m.senderName) : m.senderKey !== convKey.slice(2) && blockFilter.key(m.senderKey)))
      : rows
    const self = selfInfo ? { lat: selfInfo.lat, lon: selfInfo.lon } : null
    return placeMessages(shown, convKey, { nodes, self, tracks })
  }, [rows, convKey, blockFilter, selfInfo, nodes, tracks])

  const at = selected === null ? -1 : messages.findIndex((m) => m.id === selected)
  const following = at < 0
  const cursor = following ? messages.length - 1 : at
  const bubbles = useMemo(() => bubblesAt(messages, cursor, !following), [messages, cursor, following])

  const nameOf = (m: MapMessage) => {
    if (m.out) return 'You'
    if (m.who && nodes[m.who]) return displayName(m.who, nodes[m.who].name, notes)
    return senderName(m.senderName) || 'Unknown'
  }

  return { convKey, options, messages, cursor, following, bubbles, nameOf }
}
