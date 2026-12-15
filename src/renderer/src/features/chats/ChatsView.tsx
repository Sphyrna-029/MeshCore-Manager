import { ConversationList } from './ConversationList'
import { ChatPane } from './ChatPane'
import { EmptyState } from '@/components/EmptyState'
import { useUi } from '@/store/ui'
import { useMesh } from '@/store/mesh'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/useIsMobile'
import { SWITCHER_KEYS } from '@/components/NavRail'

export function ChatsView() {
  const active = useUi((s) => s.activeConv)
  const deviceKey = useMesh((s) => s.deviceKey)
  const set = useUi((s) => s.set)
  const mobile = useIsMobile()

  if (!deviceKey) {
    return (
      <EmptyState
        title="No radio connected"
        action={<Button onClick={() => set({ connectOpen: true })}>Connect a radio</Button>}
      >
        Connect a MeshCore companion radio over USB, Bluetooth or Wi‑Fi. Messages are saved on this computer, so history stays
        available offline.
      </EmptyState>
    )
  }

  // A phone shows the list or the open chat, never both.
  if (mobile) return active ? <ChatPane key={active} convKey={active} /> : <ConversationList />

  return (
    <div className="flex h-full min-w-0">
      <ConversationList />
      <div className="min-w-0 flex-1">
        {active ? (
          <ChatPane key={active} convKey={active} />
        ) : (
          <EmptyState title="Pick a conversation">
            Choose a chat or channel on the left, or start a new one. Press {SWITCHER_KEYS} to find any chat or contact.
          </EmptyState>
        )}
      </div>
    </div>
  )
}
