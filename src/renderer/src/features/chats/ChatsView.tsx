import { ConversationList } from './ConversationList'
import { ChatPane } from './ChatPane'
import { EmptyState } from '@/components/EmptyState'
import { useUi } from '@/store/ui'
import { useMesh } from '@/store/mesh'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/useIsMobile'
import { SWITCHER_KEYS } from '@/components/NavRail'
import { ContactDetail } from '../contacts/ContactDetail'

export function ChatsView() {
  const active = useUi((s) => s.activeConv)
  const deviceKey = useMesh((s) => s.deviceKey)
  const set = useUi((s) => s.set)
  const mobile = useIsMobile()
  const detailKey = useUi((s) => s.chatDetailKey)
  const hasDetail = useMesh((s) => !!detailKey && !!s.contacts[detailKey])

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

  // A sender's details, opened by clicking their name. Beside the chat when the window is wide; narrower, over its
  // right side; on a phone, over the whole screen.
  const detail = hasDetail && detailKey && (
    <ContactDetail
      key={detailKey}
      keyHex={detailKey}
      panel
      backLabel="Back to chat"
      className="md:absolute md:inset-y-0 md:right-0 md:left-auto md:z-20 md:shadow-lg xl:static xl:z-auto xl:shadow-none"
      onClose={() => set({ chatDetailKey: null })}
    />
  )

  // A phone shows the list or the open chat, never both.
  if (mobile)
    return active ? (
      <>
        <ChatPane key={active} convKey={active} />
        {detail}
      </>
    ) : (
      <ConversationList />
    )

  return (
    <div className="relative flex h-full min-w-0">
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
      {detail}
    </div>
  )
}
