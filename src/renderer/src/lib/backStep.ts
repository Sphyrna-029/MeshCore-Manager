import type { View } from '@/store/ui'

interface Screens {
  view: View
  activeConv: string | null
  chatDetailKey: string | null
  detailKey: string | null
}

/**
 * What a phone's back button or gesture does, innermost first: close a sender's details over a chat, go back a page in
 * a room's page view (`'page'`, when `pageBack` says there is one), close the chat, close a contact's details; from
 * any other tab, go to Chats. Null on the chat list itself, where back leaves the app.
 */
export function backStep(s: Screens, pageBack = false): Partial<Screens> | 'page' | null {
  if (s.view === 'chats') {
    if (s.activeConv && s.chatDetailKey) return { chatDetailKey: null }
    if (s.activeConv && pageBack) return 'page'
    if (s.activeConv) return { activeConv: null }
    return null
  }
  if (s.view === 'contacts' && s.detailKey) return { detailKey: null }
  return { view: 'chats' }
}
