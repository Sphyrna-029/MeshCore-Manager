import { create } from 'zustand'
import type { MeshCoreClient } from '@/lib/meshcore/client'
import type {
  BattAndStorage,
  ChannelInfo,
  Contact,
  DeviceInfo,
  LoginResult,
  SelfInfo,
} from '@/lib/meshcore/types'
import type { DecodedPacket } from '@/lib/meshcore/packet'
import type { TransportKind } from '@/lib/meshcore/transports/transport'

export type ConnStatus = 'disconnected' | 'connecting' | 'syncing' | 'connected' | 'reconnecting'

export interface RxLogItem {
  id: number
  at: number
  snr: number
  rssi: number
  raw: Uint8Array
  packet: DecodedPacket | null
  note?: string
  /** Channel messages that decrypted: who sent it, and on which channel. */
  sender?: string
  channel?: string
}

export interface NoiseSample {
  at: number
  noiseFloor: number
  rssi: number
  snr: number
}

interface MeshState {
  status: ConnStatus
  error: string | null
  client: MeshCoreClient | null
  transportKind: TransportKind | null
  transportLabel: string
  deviceKey: string | null
  selfInfo: SelfInfo | null
  deviceInfo: DeviceInfo | null
  battery: BattAndStorage | null
  contacts: Record<string, Contact>
  lastHeard: Record<string, number>
  channels: ChannelInfo[]
  /** Adverts from nodes not in the contact list (manual-add mode). */
  discovered: Record<string, { contact: Contact; at: number }>
  /** Discovered nodes already shown on the Contacts Discovered tab. The Contacts badge counts the others. */
  discoveredSeen: Record<string, true>
  logins: Record<string, LoginResult & { at: number }>
  rxLog: RxLogItem[]
  noise: NoiseSample[]
  contactsFull: boolean
  set: (patch: Partial<MeshState>) => void
}

export const useMesh = create<MeshState>()((set) => ({
  status: 'disconnected',
  error: null,
  client: null,
  transportKind: null,
  transportLabel: '',
  deviceKey: null,
  selfInfo: null,
  deviceInfo: null,
  battery: null,
  contacts: {},
  lastHeard: {},
  channels: [],
  discovered: {},
  discoveredSeen: {},
  logins: {},
  rxLog: [],
  noise: [],
  contactsFull: false,
  set: (patch) => set(patch),
}))

export const getClient = () => useMesh.getState().client
