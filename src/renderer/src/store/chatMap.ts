import { create } from 'zustand'

const STORAGE_KEY = 'meshcore-chat-map'

interface Saved {
  /** The map shows a conversation's messages where their senders were. */
  on: boolean
  /** The message list is minimized to a button on the map. */
  min: boolean
  /** The conversation shown; null for the one open in Chats, else the most recent. */
  convKey: string | null
}

interface ChatMapState extends Saved {
  /** The message the map shows the conversation as of; null follows the newest. */
  selected: number | null
  /** Stepping through the conversation a message at a time. */
  playing: boolean
}

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return { on: s.on === true, min: s.min === true, convKey: typeof s.convKey === 'string' ? s.convKey : null }
  } catch {
    return { on: false, min: false, convKey: null }
  }
}

/** Chat on the map. Whether it is shown, and which conversation, are remembered between sessions. */
export const useChatMap = create<ChatMapState>(() => ({ ...load(), selected: null, playing: false }))

function save(patch: Partial<Saved>) {
  useChatMap.setState(patch)
  const { on, min, convKey } = useChatMap.getState()
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ on, min, convKey }))
  } catch {
    /* storage full or disabled */
  }
}

/** Turning it on always shows the list, so you can see what it does. */
export function setChatMap(on: boolean) {
  save(on ? { on, min: false } : { on })
  if (!on) useChatMap.setState({ selected: null, playing: false })
}

export function setChatMapMin(min: boolean) {
  save({ min })
  if (min) useChatMap.setState({ playing: false })
}

export function setChatMapConv(convKey: string) {
  save({ convKey })
  useChatMap.setState({ selected: null, playing: false })
}

/** Shows the conversation as of a message; null follows the newest again. */
export function selectChatMessage(id: number | null) {
  useChatMap.setState(id === null ? { selected: null, playing: false } : { selected: id })
}

export function setChatPlaying(playing: boolean) {
  useChatMap.setState({ playing })
}
