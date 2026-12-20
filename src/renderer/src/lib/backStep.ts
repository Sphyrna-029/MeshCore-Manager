import type { View } from '@/store/ui'

interface Screens {
  view: View
  activeConv: string | null
  chatDetailKey: string | null
  detailKey: string | null
}

/**
 * What a phone's back button or gesture closes, innermost first: a sender's details over a chat, then the chat, then a
 * contact's details; from any other tab it goes to Chats. Null on the chat list itself, where back leaves the app.
 */
export function backStep(s: Screens): Partial<Screens> | null {
  if (s.view === 'chats') {
    if (s.activeConv && s.chatDetailKey) return { chatDetailKey: null }
    if (s.activeConv) return { activeConv: null }
    return null
  }
  if (s.view === 'contacts' && s.detailKey) return { detailKey: null }
  return { view: 'chats' }
}
