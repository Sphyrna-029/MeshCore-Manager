import { Reader, Writer, fromUtf8, truncateUtf8 } from './bytes'
import { Cmd, MAX_PATH_SIZE, Push, Resp } from './constants'
import type {
  AdvertPathInfo,
  BattAndStorage,
  ChannelData,
  ChannelInfo,
  ChannelMessage,
  Contact,
  ContactMessage,
  DeviceInfo,
  DeviceStats,
  FloodScope,
  FreqRange,
  LoginResult,
  PathDiscoveryResult,
  SelfInfo,
  SentResult,
  TraceResult,
} from './types'
import { pathByteLen } from './path'

// ---------------------------------------------------------------------------
// Decoding: firmware -> app frames
// ---------------------------------------------------------------------------

export type Frame =
  | { code: typeof Resp.Ok; value?: number }
  | { code: typeof Resp.Err; err: number }
  | { code: typeof Resp.ContactsStart; count: number }
  | { code: typeof Resp.Contact; contact: Contact }
  | { code: typeof Resp.EndOfContacts; mostRecentLastMod: number }
  | { code: typeof Resp.SelfInfo; info: SelfInfo }
  | { code: typeof Resp.Sent; sent: SentResult }
  | { code: typeof Resp.ContactMsgRecv | typeof Resp.ContactMsgRecvV3; msg: ContactMessage }
  | { code: typeof Resp.ChannelMsgRecv | typeof Resp.ChannelMsgRecvV3; msg: ChannelMessage }
  | { code: typeof Resp.CurrTime; time: number }
  | { code: typeof Resp.NoMoreMessages }
  | { code: typeof Resp.ExportContact; advert: Uint8Array }
  | { code: typeof Resp.BattAndStorage; batt: BattAndStorage }
  | { code: typeof Resp.DeviceInfo; info: DeviceInfo }
  | { code: typeof Resp.PrivateKey; key: Uint8Array }
  | { code: typeof Resp.Disabled }
  | { code: typeof Resp.ChannelInfo; channel: ChannelInfo }
  | { code: typeof Resp.SignStart; maxLen: number }
  | { code: typeof Resp.Signature; signature: Uint8Array }
  | { code: typeof Resp.CustomVars; vars: Record<string, string> }
  | { code: typeof Resp.AdvertPath; path: AdvertPathInfo }
  | { code: typeof Resp.TuningParams; rxDelayBase: number; airtimeFactor: number }
  | { code: typeof Resp.Stats; stats: DeviceStats }
  | { code: typeof Resp.AutoAddConfig; config: number; maxHops: number }
  | { code: typeof Resp.AllowedRepeatFreq; ranges: FreqRange[] }
  | { code: typeof Resp.ChannelDataRecv; data: ChannelData }
  | { code: typeof Resp.DefaultFloodScope; scope: FloodScope | null }
  | { code: typeof Resp.CliReply; text: string }
  | { code: typeof Push.Advert; publicKey: Uint8Array }
  | { code: typeof Push.PathUpdated; publicKey: Uint8Array }
  | { code: typeof Push.SendConfirmed; ack: number; roundTripMs: number }
  | { code: typeof Push.MsgWaiting }
  | { code: typeof Push.RawData; snr: number; rssi: number; payload: Uint8Array }
  | { code: typeof Push.LoginSuccess | typeof Push.LoginFail; login: LoginResult }
  | { code: typeof Push.StatusResponse; pubKeyPrefix: Uint8Array; data: Uint8Array }
  | { code: typeof Push.LogRxData; snr: number; rssi: number; raw: Uint8Array }
  | { code: typeof Push.TraceData; trace: TraceResult }
  | { code: typeof Push.NewAdvert; contact: Contact }
  | { code: typeof Push.TelemetryResponse; pubKeyPrefix: Uint8Array; lpp: Uint8Array }
  | { code: typeof Push.BinaryResponse; tag: number; data: Uint8Array }
  | { code: typeof Push.PathDiscoveryResponse; result: PathDiscoveryResult }
  | { code: typeof Push.ControlData; snr: number; rssi: number; pathLen: number; payload: Uint8Array }
  | { code: typeof Push.ContactDeleted; publicKey: Uint8Array }
  | { code: typeof Push.ContactsFull }
  | { code: -1; unknown: number; raw: Uint8Array }

export function isPush(code: number): boolean {
  return code >= 0x80
}

export function readContact(r: Reader): Contact {
  const publicKey = r.bytes(32)
  const type = r.u8()
  const flags = r.u8()
  const outPathLen = r.u8()
  const outPath = r.bytes(MAX_PATH_SIZE)
  const name = r.cstring(32)
  const lastAdvert = r.u32()
  const lat = r.remaining >= 4 ? r.i32() / 1e6 : 0
  const lon = r.remaining >= 4 ? r.i32() / 1e6 : 0
  const lastMod = r.remaining >= 4 ? r.u32() : 0
  return { publicKey, type, flags, outPathLen, outPath, name, lastAdvert, lat, lon, lastMod }
}

function readSnr(r: Reader): number {
  return r.i8() / 4
}

export function decodeFrame(buf: Uint8Array): Frame {
  const r = new Reader(buf)
  const code = r.u8()
  switch (code) {
    case Resp.Ok:
      return { code, value: r.remaining >= 4 ? r.u32() : undefined }
    case Resp.Err:
      return { code, err: r.remaining >= 1 ? r.u8() : 0 }
    case Resp.ContactsStart:
      return { code, count: r.u32() }
    case Resp.Contact:
      return { code, contact: readContact(r) }
    case Resp.EndOfContacts:
      return { code, mostRecentLastMod: r.remaining >= 4 ? r.u32() : 0 }
    case Resp.SelfInfo: {
      const advType = r.u8()
      const txPower = r.i8()
      const maxTxPower = r.i8()
      const publicKey = r.bytes(32)
      const lat = r.i32() / 1e6
      const lon = r.i32() / 1e6
      const multiAcks = r.u8()
      const advertLocPolicy = r.u8()
      const tm = r.u8()
      const manualAddContacts = r.u8()
      const radioFreq = r.u32() / 1000
      const radioBw = r.u32() / 1000
      const radioSf = r.u8()
      const radioCr = r.u8()
      const name = r.restUtf8()
      return {
        code,
        info: {
          advType,
          txPower,
          maxTxPower,
          publicKey,
          lat,
          lon,
          multiAcks,
          advertLocPolicy,
          telemetryModeBase: tm & 0b11,
          telemetryModeLoc: (tm >> 2) & 0b11,
          telemetryModeEnv: (tm >> 4) & 0b11,
          manualAddContacts,
          radioFreq,
          radioBw,
          radioSf,
          radioCr,
          name,
        },
      }
    }
    case Resp.Sent:
      return { code, sent: { flood: r.u8() === 1, tag: r.u32(), timeoutMs: r.u32() } }
    case Resp.ContactMsgRecv:
    case Resp.ContactMsgRecvV3: {
      let snr: number | undefined
      if (code === Resp.ContactMsgRecvV3) {
        snr = readSnr(r)
        r.u16() // reserved
      }
      const pubKeyPrefix = r.bytes(6)
      const pathLen = r.u8()
      const txtType = r.u8()
      const senderTimestamp = r.u32()
      const authorPrefix = txtType === 2 && r.remaining >= 4 ? r.bytes(4) : undefined
      const text = fromUtf8(r.rest())
      return { code, msg: { snr, pubKeyPrefix, pathLen, txtType, senderTimestamp, authorPrefix, text } }
    }
    case Resp.ChannelMsgRecv:
    case Resp.ChannelMsgRecvV3: {
      let snr: number | undefined
      if (code === Resp.ChannelMsgRecvV3) {
        snr = readSnr(r)
        r.u16()
      }
      const channelIdx = r.u8()
      const pathLen = r.u8()
      const txtType = r.u8()
      const senderTimestamp = r.u32()
      const text = fromUtf8(r.rest())
      return { code, msg: { snr, channelIdx, pathLen, txtType, senderTimestamp, text } }
    }
    case Resp.CurrTime:
      return { code, time: r.u32() }
    case Resp.NoMoreMessages:
      return { code }
    case Resp.ExportContact:
      return { code, advert: r.rest() }
    case Resp.BattAndStorage: {
      const milliVolts = r.u16()
      const usedKb = r.remaining >= 4 ? r.u32() : undefined
      const totalKb = r.remaining >= 4 ? r.u32() : undefined
      return { code, batt: { milliVolts, usedKb, totalKb } }
    }
    case Resp.DeviceInfo: {
      const info: DeviceInfo = { firmwareVer: r.u8() }
      if (info.firmwareVer >= 3 && r.remaining >= 78) {
        info.maxContacts = r.u8() * 2
        info.maxChannels = r.u8()
        info.blePin = r.u32()
        info.firmwareBuild = r.cstring(12).trim()
        info.model = r.cstring(40).trim()
        info.version = r.cstring(20).trim()
        if (r.remaining >= 1) info.clientRepeat = r.u8() !== 0
        if (r.remaining >= 1) info.pathHashMode = r.u8()
      }
      return { code, info }
    }
    case Resp.PrivateKey:
      return { code, key: r.bytes(64) }
    case Resp.Disabled:
      return { code }
    case Resp.ChannelInfo: {
      const index = r.u8()
      const name = r.cstring(32)
      const secret = r.bytes(Math.min(16, r.remaining))
      return { code, channel: { index, name, secret } }
    }
    case Resp.SignStart:
      r.u8()
      return { code, maxLen: r.u32() }
    case Resp.Signature:
      return { code, signature: r.rest() }
    case Resp.CustomVars: {
      const vars: Record<string, string> = {}
      const text = fromUtf8(r.rest())
      for (const pair of text.split(',')) {
        const i = pair.indexOf(':')
        if (i > 0) vars[pair.slice(0, i)] = pair.slice(i + 1)
      }
      return { code, vars }
    }
    case Resp.AdvertPath: {
      const recvTimestamp = r.u32()
      const pathLen = r.u8()
      const path = r.bytes(Math.min(pathByteLen(pathLen), r.remaining))
      return { code, path: { recvTimestamp, pathLen, path } }
    }
    case Resp.TuningParams:
      return { code, rxDelayBase: r.u32() / 1000, airtimeFactor: r.u32() / 1000 }
    case Resp.Stats: {
      const type = r.u8()
      if (type === 0) {
        return {
          code,
          stats: { type: 0, battMilliVolts: r.u16(), uptimeSecs: r.u32(), errFlags: r.u16(), queueLen: r.u8() },
        }
      }
      if (type === 1) {
        return {
          code,
          stats: {
            type: 1,
            noiseFloor: r.i16(),
            lastRssi: r.i8(),
            lastSnr: r.i8() / 4,
            txAirSecs: r.u32(),
            rxAirSecs: r.u32(),
          },
        }
      }
      return {
        code,
        stats: {
          type: 2,
          recv: r.u32(),
          sent: r.u32(),
          sentFlood: r.u32(),
          sentDirect: r.u32(),
          recvFlood: r.u32(),
          recvDirect: r.u32(),
          recvErrors: r.remaining >= 4 ? r.u32() : 0,
        },
      }
    }
    case Resp.AutoAddConfig:
      return { code, config: r.u8(), maxHops: r.remaining ? r.u8() : 0 }
    case Resp.AllowedRepeatFreq: {
      const ranges: FreqRange[] = []
      while (r.remaining >= 8) ranges.push({ lowerKhz: r.u32(), upperKhz: r.u32() })
      return { code, ranges }
    }
    case Resp.ChannelDataRecv: {
      const snr = readSnr(r)
      r.u16()
      const channelIdx = r.u8()
      const pathLen = r.u8()
      const dataType = r.u16()
      const len = r.u8()
      return { code, data: { snr, channelIdx, pathLen, dataType, payload: r.bytes(Math.min(len, r.remaining)) } }
    }
    case Resp.DefaultFloodScope: {
      if (r.remaining < 31 + 16) return { code, scope: null }
      return { code, scope: { name: r.cstring(31), key: r.bytes(16) } }
    }
    case Resp.CliReply:
      return { code, text: fromUtf8(r.rest()) }

    case Push.Advert:
    case Push.PathUpdated:
    case Push.ContactDeleted:
      return { code, publicKey: r.bytes(32) }
    case Push.SendConfirmed:
      return { code, ack: r.u32(), roundTripMs: r.u32() }
    case Push.MsgWaiting:
    case Push.ContactsFull:
      return { code }
    case Push.RawData: {
      const snr = readSnr(r)
      const rssi = r.i8()
      r.u8()
      return { code, snr, rssi, payload: r.rest() }
    }
    case Push.LoginSuccess:
    case Push.LoginFail: {
      const permissions = r.u8()
      const pubKeyPrefix = r.bytes(6)
      const login: LoginResult = {
        success: code === Push.LoginSuccess,
        isAdmin: (permissions & 1) === 1,
        permissions,
        pubKeyPrefix,
      }
      if (r.remaining >= 4) login.serverTime = r.u32()
      if (r.remaining >= 1) login.aclPermissions = r.u8()
      if (r.remaining >= 1) login.firmwareLevel = r.u8()
      return { code, login }
    }
    case Push.StatusResponse:
      r.u8()
      return { code, pubKeyPrefix: r.bytes(6), data: r.rest() }
    case Push.LogRxData: {
      const snr = readSnr(r)
      const rssi = r.i8()
      return { code, snr, rssi, raw: r.rest() }
    }
    case Push.TraceData: {
      r.u8()
      const pathLen = r.u8()
      const flags = r.u8()
      const tag = r.u32()
      const authCode = r.u32()
      const pathSz = flags & 0x03
      const hashSize = 1 << pathSz
      const hashes = r.bytes(pathLen)
      const hops = pathLen >> pathSz
      const snrs: number[] = []
      for (let i = 0; i < hops; i++) snrs.push(r.i8() / 4)
      const finalSnr = r.remaining ? r.i8() / 4 : 0
      const pathHashes: Uint8Array[] = []
      for (let i = 0; i < hops; i++) pathHashes.push(hashes.slice(i * hashSize, (i + 1) * hashSize))
      return { code, trace: { tag, authCode, flags, hashSize, pathHashes, snrs, finalSnr } }
    }
    case Push.NewAdvert:
      return { code, contact: readContact(r) }
    case Push.TelemetryResponse:
      r.u8()
      return { code, pubKeyPrefix: r.bytes(6), lpp: r.rest() }
    case Push.BinaryResponse:
      r.u8()
      return { code, tag: r.u32(), data: r.rest() }
    case Push.PathDiscoveryResponse: {
      r.u8()
      const pubKeyPrefix = r.bytes(6)
      const outPathLen = r.u8()
      const outPath = r.bytes(pathByteLen(outPathLen))
      const inPathLen = r.u8()
      const inPath = r.bytes(pathByteLen(inPathLen))
      return { code, result: { pubKeyPrefix, outPathLen, outPath, inPathLen, inPath } }
    }
    case Push.ControlData: {
      const snr = readSnr(r)
      const rssi = r.i8()
      const pathLen = r.u8()
      return { code, snr, rssi, pathLen, payload: r.rest() }
    }
    default:
      return { code: -1, unknown: code, raw: buf }
  }
}

// ---------------------------------------------------------------------------
// Encoding: app -> firmware commands
// ---------------------------------------------------------------------------

const w = () => new Writer()

export const encode = {
  appStart: (appName: string) => w().u8(Cmd.AppStart).u8(1).bytes([0, 0, 0, 0, 0, 0]).utf8(appName).toBytes(),
  deviceQuery: (targetVer: number) => w().u8(Cmd.DeviceQuery).u8(targetVer).toBytes(),
  sendTxtMsg: (txtType: number, attempt: number, timestamp: number, pubKeyPrefix: Uint8Array, text: string) =>
    w().u8(Cmd.SendTxtMsg).u8(txtType).u8(attempt).u32(timestamp).bytes(pubKeyPrefix.subarray(0, 6)).utf8(text).toBytes(),
  sendChannelTxtMsg: (channelIdx: number, timestamp: number, text: string) =>
    w().u8(Cmd.SendChannelTxtMsg).u8(0).u8(channelIdx).u32(timestamp).utf8(text).toBytes(),
  getContacts: (since?: number) => {
    const b = w().u8(Cmd.GetContacts)
    if (since) b.u32(since)
    return b.toBytes()
  },
  getDeviceTime: () => Uint8Array.of(Cmd.GetDeviceTime),
  setDeviceTime: (epochSecs: number) => w().u8(Cmd.SetDeviceTime).u32(epochSecs).toBytes(),
  sendSelfAdvert: (flood: boolean) => Uint8Array.of(Cmd.SendSelfAdvert, flood ? 1 : 0),
  setAdvertName: (name: string) => w().u8(Cmd.SetAdvertName).utf8(truncateUtf8(name, 31)).toBytes(),
  addUpdateContact: (c: Contact) =>
    w()
      .u8(Cmd.AddUpdateContact)
      .bytes(c.publicKey)
      .u8(c.type)
      .u8(c.flags)
      .u8(c.outPathLen)
      .bytes(padTo(c.outPath, MAX_PATH_SIZE))
      .cstring(c.name, 32)
      .u32(c.lastAdvert)
      .i32(Math.round(c.lat * 1e6))
      .i32(Math.round(c.lon * 1e6))
      .toBytes(),
  syncNextMessage: () => Uint8Array.of(Cmd.SyncNextMessage),
  setRadioParams: (freqMhz: number, bwKhz: number, sf: number, cr: number, clientRepeat?: boolean) => {
    const b = w()
      .u8(Cmd.SetRadioParams)
      .u32(Math.round(freqMhz * 1000))
      .u32(Math.round(bwKhz * 1000))
      .u8(sf)
      .u8(cr)
    if (clientRepeat !== undefined) b.u8(clientRepeat ? 1 : 0)
    return b.toBytes()
  },
  setTxPower: (dbm: number) => w().u8(Cmd.SetRadioTxPower).i8(dbm).toBytes(),
  resetPath: (publicKey: Uint8Array) => w().u8(Cmd.ResetPath).bytes(publicKey).toBytes(),
  setAdvertLatLon: (lat: number, lon: number) =>
    w()
      .u8(Cmd.SetAdvertLatLon)
      .i32(Math.round(lat * 1e6))
      .i32(Math.round(lon * 1e6))
      .toBytes(),
  removeContact: (publicKey: Uint8Array) => w().u8(Cmd.RemoveContact).bytes(publicKey).toBytes(),
  shareContact: (publicKey: Uint8Array) => w().u8(Cmd.ShareContact).bytes(publicKey).toBytes(),
  exportContact: (publicKey?: Uint8Array) => {
    const b = w().u8(Cmd.ExportContact)
    if (publicKey) b.bytes(publicKey)
    return b.toBytes()
  },
  importContact: (advert: Uint8Array) => w().u8(Cmd.ImportContact).bytes(advert).toBytes(),
  reboot: () => w().u8(Cmd.Reboot).utf8('reboot').toBytes(),
  getBattAndStorage: () => Uint8Array.of(Cmd.GetBattAndStorage),
  setTuningParams: (rxDelayBase: number, airtimeFactor: number) =>
    w()
      .u8(Cmd.SetTuningParams)
      .u32(Math.round(rxDelayBase * 1000))
      .u32(Math.round(airtimeFactor * 1000))
      .toBytes(),
  getTuningParams: () => Uint8Array.of(Cmd.GetTuningParams),
  exportPrivateKey: () => Uint8Array.of(Cmd.ExportPrivateKey),
  importPrivateKey: (key: Uint8Array) => w().u8(Cmd.ImportPrivateKey).bytes(key).toBytes(),
  sendLogin: (publicKey: Uint8Array, password: string) =>
    w().u8(Cmd.SendLogin).bytes(publicKey).utf8(truncateUtf8(password, 15)).toBytes(),
  sendStatusReq: (publicKey: Uint8Array) => w().u8(Cmd.SendStatusReq).bytes(publicKey).toBytes(),
  hasConnection: (publicKey: Uint8Array) => w().u8(Cmd.HasConnection).bytes(publicKey).toBytes(),
  logout: (publicKey: Uint8Array) => w().u8(Cmd.Logout).bytes(publicKey).toBytes(),
  getContactByKey: (publicKey: Uint8Array) => w().u8(Cmd.GetContactByKey).bytes(publicKey).toBytes(),
  getChannel: (idx: number) => Uint8Array.of(Cmd.GetChannel, idx),
  setChannel: (idx: number, name: string, secret: Uint8Array) =>
    w().u8(Cmd.SetChannel).u8(idx).cstring(name, 32).bytes(padTo(secret, 16)).toBytes(),
  signStart: () => Uint8Array.of(Cmd.SignStart),
  signData: (chunk: Uint8Array) => w().u8(Cmd.SignData).bytes(chunk).toBytes(),
  signFinish: () => Uint8Array.of(Cmd.SignFinish),
  sendTracePath: (tag: number, auth: number, flags: number, path: Uint8Array) =>
    w().u8(Cmd.SendTracePath).u32(tag).u32(auth).u8(flags).bytes(path).toBytes(),
  setDevicePin: (pin: number) => w().u8(Cmd.SetDevicePin).u32(pin).toBytes(),
  setOtherParams: (p: {
    manualAddContacts: number
    telemetryModeBase: number
    telemetryModeLoc: number
    telemetryModeEnv: number
    advertLocPolicy: number
    multiAcks: number
  }) =>
    w()
      .u8(Cmd.SetOtherParams)
      .u8(p.manualAddContacts)
      .u8((p.telemetryModeEnv << 4) | (p.telemetryModeLoc << 2) | p.telemetryModeBase)
      .u8(p.advertLocPolicy)
      .u8(p.multiAcks)
      .toBytes(),
  sendTelemetryReq: (publicKey?: Uint8Array) => {
    const b = w().u8(Cmd.SendTelemetryReq).bytes([0, 0, 0])
    if (publicKey) b.bytes(publicKey)
    return b.toBytes()
  },
  getCustomVars: () => Uint8Array.of(Cmd.GetCustomVars),
  setCustomVar: (name: string, value: string) => w().u8(Cmd.SetCustomVar).utf8(`${name}:${value}`).toBytes(),
  getAdvertPath: (publicKey: Uint8Array) => w().u8(Cmd.GetAdvertPath).u8(0).bytes(publicKey).toBytes(),
  sendBinaryReq: (publicKey: Uint8Array, data: Uint8Array) =>
    w().u8(Cmd.SendBinaryReq).bytes(publicKey).bytes(data).toBytes(),
  factoryReset: () => w().u8(Cmd.FactoryReset).utf8('reset').toBytes(),
  sendPathDiscoveryReq: (publicKey: Uint8Array) =>
    w().u8(Cmd.SendPathDiscoveryReq).u8(0).bytes(publicKey).toBytes(),
  setFloodScopeKey: (key: Uint8Array | null) => {
    const b = w().u8(Cmd.SetFloodScopeKey).u8(0)
    if (key) b.bytes(key.subarray(0, 16))
    return b.toBytes()
  },
  setFloodUnscoped: () => Uint8Array.of(Cmd.SetFloodScopeKey, 1),
  getStats: (type: number) => Uint8Array.of(Cmd.GetStats, type),
  sendAnonReq: (publicKey: Uint8Array, data: Uint8Array) =>
    w().u8(Cmd.SendAnonReq).bytes(publicKey).bytes(data).toBytes(),
  setAutoAddConfig: (config: number, maxHops: number) => Uint8Array.of(Cmd.SetAutoAddConfig, config, maxHops),
  getAutoAddConfig: () => Uint8Array.of(Cmd.GetAutoAddConfig),
  getAllowedRepeatFreq: () => Uint8Array.of(Cmd.GetAllowedRepeatFreq),
  setPathHashMode: (mode: number) => Uint8Array.of(Cmd.SetPathHashMode, 0, mode),
  sendChannelData: (channelIdx: number, dataType: number, payload: Uint8Array, path?: { len: number; bytes: Uint8Array }) => {
    const b = w().u8(Cmd.SendChannelData).u8(channelIdx)
    if (path) b.u8(path.len).bytes(path.bytes)
    else b.u8(0xff)
    return b.u16(dataType).bytes(payload).toBytes()
  },
  setDefaultFloodScope: (scope: FloodScope | null) => {
    const b = w().u8(Cmd.SetDefaultFloodScope)
    if (scope) b.cstring(scope.name, 31).bytes(padTo(scope.key, 16))
    return b.toBytes()
  },
  getDefaultFloodScope: () => Uint8Array.of(Cmd.GetDefaultFloodScope),
  runCliCommand: (text: string) => w().u8(Cmd.RunCliCommand).utf8(text).toBytes(),
}

function padTo(b: Uint8Array, n: number): Uint8Array {
  if (b.length === n) return b
  const out = new Uint8Array(n)
  out.set(b.subarray(0, n))
  return out
}
