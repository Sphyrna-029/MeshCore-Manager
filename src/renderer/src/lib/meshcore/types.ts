export interface SelfInfo {
  advType: number
  txPower: number
  maxTxPower: number
  publicKey: Uint8Array
  lat: number
  lon: number
  multiAcks: number
  advertLocPolicy: number
  telemetryModeBase: number
  telemetryModeLoc: number
  telemetryModeEnv: number
  manualAddContacts: number
  radioFreq: number // MHz
  radioBw: number // kHz
  radioSf: number
  radioCr: number
  name: string
}

export interface DeviceInfo {
  firmwareVer: number
  maxContacts?: number
  maxChannels?: number
  blePin?: number
  firmwareBuild?: string
  model?: string
  version?: string
  clientRepeat?: boolean // v9+
  pathHashMode?: number // v10+
}

export interface Contact {
  publicKey: Uint8Array
  type: number
  flags: number
  outPathLen: number // encoded; 0xff = unknown (flood)
  outPath: Uint8Array // 64 bytes
  name: string
  lastAdvert: number // unix secs (sender clock)
  lat: number
  lon: number
  lastMod: number
}

export interface ChannelInfo {
  index: number
  name: string
  secret: Uint8Array // 16 bytes
}

export interface ContactMessage {
  snr?: number
  pubKeyPrefix: Uint8Array // 6 bytes
  pathLen: number // 0xff = direct
  txtType: number
  senderTimestamp: number
  /** For SignedPlain (room server posts): 4-byte author key prefix. */
  authorPrefix?: Uint8Array
  text: string
}

export interface ChannelMessage {
  snr?: number
  channelIdx: number
  pathLen: number
  txtType: number
  senderTimestamp: number
  text: string
}

export interface ChannelData {
  snr: number
  channelIdx: number
  pathLen: number
  dataType: number
  payload: Uint8Array
}

export interface SentResult {
  flood: boolean
  tag: number // expected ACK crc, or request tag
  timeoutMs: number
}

export interface BattAndStorage {
  milliVolts: number
  usedKb?: number
  totalKb?: number
}

export interface CoreStats {
  type: 0
  battMilliVolts: number
  uptimeSecs: number
  errFlags: number
  queueLen: number
}
export interface RadioStats {
  type: 1
  noiseFloor: number
  lastRssi: number
  lastSnr: number
  txAirSecs: number
  rxAirSecs: number
}
export interface PacketStats {
  type: 2
  recv: number
  sent: number
  sentFlood: number
  sentDirect: number
  recvFlood: number
  recvDirect: number
  recvErrors: number
}
export type DeviceStats = CoreStats | RadioStats | PacketStats

export interface RepeaterStatus {
  battMilliVolts: number
  txQueueLen: number
  noiseFloor: number
  lastRssi: number
  packetsRecv: number
  packetsSent: number
  airTimeSecs: number
  upTimeSecs: number
  sentFlood: number
  sentDirect: number
  recvFlood: number
  recvDirect: number
  errEvents: number
  lastSnr: number
  directDups: number
  floodDups: number
  rxAirTimeSecs?: number
  recvErrors?: number
}

export interface Neighbour {
  pubKeyPrefix: Uint8Array
  heardSecondsAgo: number
  snr: number
}

export interface LoginResult {
  success: boolean
  isAdmin: boolean
  permissions: number
  pubKeyPrefix: Uint8Array
  serverTime?: number
  aclPermissions?: number
  firmwareLevel?: number
}

export interface TraceResult {
  tag: number
  authCode: number
  flags: number
  hashSize: number
  pathHashes: Uint8Array[]
  snrs: number[] // per hop, dB
  finalSnr: number
}

export interface PathDiscoveryResult {
  pubKeyPrefix: Uint8Array
  outPathLen: number
  outPath: Uint8Array
  inPathLen: number
  inPath: Uint8Array
}

export interface RxLogEntry {
  snr: number
  rssi: number
  raw: Uint8Array
}

export interface AdvertPathInfo {
  recvTimestamp: number
  pathLen: number
  path: Uint8Array
}

export interface FloodScope {
  name: string
  key: Uint8Array
}

export interface FreqRange {
  lowerKhz: number
  upperKhz: number
}
