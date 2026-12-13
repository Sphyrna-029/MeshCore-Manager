import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Theme = 'system' | 'light' | 'dark'
export type MediaPreview = 'always' | 'private' | 'click' | 'never'
export type GifProvider = 'giphy' | 'tenor' | 'none'

export interface LastConnection {
  kind: 'serial' | 'ble' | 'tcp'
  host?: string
  port?: number
  label?: string
}

interface SettingsState {
  theme: Theme
  sendOnEnter: boolean
  use24h: boolean
  showSignal: boolean
  notifyDirect: boolean
  notifyChannels: boolean
  notifyMentions: boolean
  notifySound: boolean
  mediaPreview: MediaPreview
  gifProvider: GifProvider
  giphyKey: string
  tenorKey: string
  gifRating: 'g' | 'pg' | 'pg-13' | 'r'
  maxAttempts: number
  floodOnLastAttempt: boolean
  autoReconnect: boolean
  lastConnection: LastConnection | null
  tcpHost: string
  tcpPort: number
  recentEmoji: string[]
  set: (patch: Partial<Omit<SettingsState, 'set' | 'pushRecentEmoji'>>) => void
  pushRecentEmoji: (e: string) => void
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      theme: 'system',
      sendOnEnter: true,
      use24h: true,
      showSignal: true,
      notifyDirect: true,
      notifyChannels: false,
      notifyMentions: true,
      notifySound: false,
      mediaPreview: 'always',
      gifProvider: 'giphy',
      giphyKey: '',
      tenorKey: '',
      gifRating: 'pg-13',
      maxAttempts: 3,
      floodOnLastAttempt: true,
      autoReconnect: true,
      lastConnection: null,
      tcpHost: '',
      tcpPort: 5000,
      recentEmoji: [],
      set: (patch) => set(patch),
      pushRecentEmoji: (e) => set({ recentEmoji: [e, ...get().recentEmoji.filter((x) => x !== e)].slice(0, 24) }),
    }),
    { name: 'meshcore-settings', version: 1 },
  ),
)
