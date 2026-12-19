import { useLiveQuery } from 'dexie-react-hooks'
import { db, type ConversationState } from '@/lib/db'
import { useMesh } from '@/store/mesh'

export function useConversations(): ConversationState[] {
  const deviceKey = useMesh((s) => s.deviceKey)
  return (
    useLiveQuery(
      () => (deviceKey ? db.conversations.where('deviceKey').equals(deviceKey).toArray() : []),
      [deviceKey],
    ) ?? []
  )
}

/** Whether an emergency channel has unread messages, which turns the Chats badge red. */
export function useUrgentUnread(): boolean {
  return useConversations().some((c) => c.emergency && c.unread > 0)
}

export function useUnreadTotal(): number {
  const convs = useConversations()
  return convs.filter((c) => !c.muted && !c.convKey.startsWith('cli:')).reduce((n, c) => n + c.unread, 0)
}
