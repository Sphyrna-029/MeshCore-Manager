import { create } from 'zustand'
import type { ReplyRef } from '@/lib/db'

export type View = 'chats' | 'contacts' | 'map' | 'tools' | 'settings'

interface UiState {
  view: View
  /** Open conversation (`c:<key>`, `ch:<secret>`). */
  activeConv: string | null
  /** Contact whose detail panel is open. */
  detailKey: string | null
  /** Node whose details are open beside the chat, from clicking a sender's name. Closes when the chat changes. */
  chatDetailKey: string | null
  connectOpen: boolean
  /** The quick switcher (Ctrl+K). */
  switcherOpen: boolean
  /** Settings tab to show next time Settings opens. */
  settingsTab: 'device' | 'radio' | 'contacts' | 'advanced' | 'app' | null
  /** The message the composer is replying to, in a channel or room. */
  replyTo: (ReplyRef & { convKey: string }) | null
  set: (patch: Partial<UiState>) => void
  openConversation: (convKey: string) => void
}

export const useUi = create<UiState>()((set) => ({
  view: 'chats',
  activeConv: null,
  detailKey: null,
  chatDetailKey: null,
  connectOpen: false,
  switcherOpen: false,
  settingsTab: null,
  replyTo: null,
  set: (patch) => set(patch),
  openConversation: (convKey) => set((s) => (s.activeConv === convKey ? { view: 'chats' } : { view: 'chats', activeConv: convKey, chatDetailKey: null })),
}))
