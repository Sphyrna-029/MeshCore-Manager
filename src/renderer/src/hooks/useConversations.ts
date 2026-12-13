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

export function useUnreadTotal(): number {
  const convs = useConversations()
  return convs.filter((c) => !c.muted && !c.convKey.startsWith('cli:')).reduce((n, c) => n + c.unread, 0)
}
