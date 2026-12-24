import { Writer, bytesEqual, toHex } from './bytes'
import { decodeFrame, encode, isPush, type Frame } from './codec'
import { APP_NAME, APP_TARGET_VER, BinaryReq, ErrMessage, Push, Resp, StatsType } from './constants'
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
  Neighbour,
  PathDiscoveryResult,
  RepeaterStatus,
  SelfInfo,
  SentResult,
  TraceResult,
} from './types'
import type { Transport } from './transports/transport'
import { randomBytes } from './crypto'
import { Reader } from './bytes'

export class MeshCoreError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message)
  }
}

type Step<T> = { done: T } | 'more' | 'skip'
const done = <T>(v: T): Step<T> => ({ done: v })

interface Pending {
  cmd: Uint8Array
  handle: (f: Frame) => Step<unknown>
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timeoutMs: number
  timer?: ReturnType<typeof setTimeout>
}

interface PushWaiter {
  match: (f: Frame) => unknown
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

export type ClientEvent =
  | { type: 'push'; frame: Frame }
  | { type: 'contactMessage'; msg: ContactMessage }
  | { type: 'channelMessage'; msg: ChannelMessage }
  | { type: 'channelData'; data: ChannelData }
  | { type: 'traffic'; dir: 'tx' | 'rx'; bytes: Uint8Array }
  | { type: 'disconnected'; reason?: string }

type Listener = (e: ClientEvent) => void

const DEFAULT_TIMEOUT = 5000

/**
 * Companion-protocol client. Commands go out one at a time; each non-push frame is offered to the
 * command in flight. Push frames (>= 0x80) are broadcast to listeners and to any push waiters.
 */
export class MeshCoreClient {
  private queue: Pending[] = []
  private current: Pending | null = null
  private waiters = new Set<PushWaiter>()
  private listeners = new Set<Listener>()
  private draining: Promise<void> | null = null
  private drainAgain = false
  private closed = false

  selfInfo: SelfInfo | null = null
  deviceInfo: DeviceInfo | null = null

  constructor(readonly transport: Transport) {
    transport.onFrame = (f) => this.handleFrame(f)
    transport.onClose = (reason) => this.handleClose(reason)
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(e: ClientEvent) {
    for (const l of this.listeners) {
      try {
        l(e)
      } catch (err) {
        console.error('listener failed', err)
      }
    }
  }

  get firmwareVer(): number {
    return this.deviceInfo?.firmwareVer ?? 0
  }

  // ---------------------------------------------------------------------------
  // Plumbing
  // ---------------------------------------------------------------------------

  private handleFrame(raw: Uint8Array) {
    this.emit({ type: 'traffic', dir: 'rx', bytes: raw })
    let frame: Frame
    try {
      frame = decodeFrame(raw)
    } catch (e) {
      console.warn('Could not decode frame', toHex(raw), e)
      return
    }

    if (frame.code !== -1 && isPush(frame.code)) {
      for (const w of [...this.waiters]) {
        const v = w.match(frame)
        if (v !== undefined) {
          this.waiters.delete(w)
          clearTimeout(w.timer)
          w.resolve(v)
        }
      }
      if (frame.code === Push.MsgWaiting) void this.drainMessages()
      this.emit({ type: 'push', frame })
      return
    }

    const cur = this.current
    if (!cur) {
      console.debug('Unsolicited frame', frame)
      return
    }
    if (frame.code === Resp.Disabled) {
      this.finish(cur, new MeshCoreError('This feature is disabled in the device firmware'))
      return
    }
    let step: Step<unknown>
    try {
      step = cur.handle(frame)
    } catch (e) {
      this.finish(cur, e instanceof Error ? e : new Error(String(e)))
      return
    }
    if (step === 'skip') {
      if (frame.code === Resp.Err) {
        this.finish(cur, new MeshCoreError(ErrMessage[frame.err] ?? `Device error ${frame.err}`, frame.err))
      }
      return
    }
    if (step === 'more') {
      this.armTimer(cur)
      return
    }
    this.finish(cur, null, step.done)
  }

  private finish(p: Pending, err: Error | null, value?: unknown) {
    clearTimeout(p.timer)
    if (this.current === p) this.current = null
    if (err) p.reject(err)
    else p.resolve(value)
    this.pump()
  }

  private armTimer(p: Pending) {
    clearTimeout(p.timer)
    p.timer = setTimeout(() => this.finish(p, new MeshCoreError('The radio did not respond in time')), p.timeoutMs)
  }

  private pump() {
    if (this.current || this.closed) return
    const next = this.queue.shift()
    if (!next) return
    this.current = next
    this.armTimer(next)
    this.emit({ type: 'traffic', dir: 'tx', bytes: next.cmd })
    this.transport.send(next.cmd).catch((e) => this.finish(next, e instanceof Error ? e : new Error(String(e))))
  }

  /** Queue a command and resolve with whatever `handle` extracts from the reply frames. */
  request<T>(cmd: Uint8Array, handle: (f: Frame) => Step<T>, timeoutMs = DEFAULT_TIMEOUT): Promise<T> {
    if (this.closed) return Promise.reject(new MeshCoreError('Not connected'))
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ cmd, handle, resolve: resolve as (v: unknown) => void, reject, timeoutMs })
      this.pump()
    })
  }

  private ok(cmd: Uint8Array, timeoutMs?: number): Promise<number | undefined> {
    return this.request(cmd, (f) => (f.code === Resp.Ok ? done(f.value) : 'skip'), timeoutMs)
  }

  /** Register a push waiter before sending, so a reply that races the command's own response is not lost. */
  private waitPush<T>(match: (f: Frame) => T | undefined, timeoutMs: number) {
    let waiter!: PushWaiter
    const promise = new Promise<T>((resolve, reject) => {
      waiter = { match, resolve: resolve as (v: unknown) => void, reject }
    })
    const arm = (ms: number) => {
      clearTimeout(waiter.timer)
      waiter.timer = setTimeout(() => {
        this.waiters.delete(waiter)
        waiter.reject(new MeshCoreError('No reply from the remote node'))
      }, ms)
    }
    arm(timeoutMs)
    this.waiters.add(waiter)
    const cancel = (e: Error) => {
      if (this.waiters.delete(waiter)) {
        clearTimeout(waiter.timer)
        waiter.reject(e)
      }
    }
    return { promise, arm, cancel }
  }

  /** Send a request that is answered first by RESP_CODE_SENT, then later by a push from the remote node. */
  private async remoteRequest<T>(
    cmd: Uint8Array,
    match: (f: Frame, sent: SentResult | null) => T | undefined,
    extraMs = 3000,
  ): Promise<T> {
    let sent: SentResult | null = null
    const w = this.waitPush<T>((f) => match(f, sent), 30000)
    try {
      sent = await this.request(cmd, (f) => (f.code === Resp.Sent ? done(f.sent) : 'skip'))
    } catch (e) {
      w.cancel(e as Error)
      throw e
    }
    w.arm(sent.timeoutMs + extraMs)
    return w.promise
  }

  private handleClose(reason?: string) {
    if (this.closed) return
    this.closed = true
    const err = new MeshCoreError('Disconnected')
    if (this.current) {
      clearTimeout(this.current.timer)
      this.current.reject(err)
      this.current = null
    }
    for (const p of this.queue) p.reject(err)
    this.queue = []
    for (const w of this.waiters) {
      clearTimeout(w.timer)
      w.reject(err)
    }
    this.waiters.clear()
    this.emit({ type: 'disconnected', reason })
  }

  async connect(): Promise<void> {
    await this.transport.open()
    this.deviceInfo = await this.deviceQuery()
    this.selfInfo = await this.appStart()
  }

  async disconnect() {
    try {
      await this.transport.close()
    } finally {
      this.handleClose()
    }
  }

  // ---------------------------------------------------------------------------
  // Session and device
  // ---------------------------------------------------------------------------

  deviceQuery(): Promise<DeviceInfo> {
    return this.request(encode.deviceQuery(APP_TARGET_VER), (f) => (f.code === Resp.DeviceInfo ? done(f.info) : 'skip'))
  }

  appStart(): Promise<SelfInfo> {
    return this.request(encode.appStart(APP_NAME), (f) => (f.code === Resp.SelfInfo ? done(f.info) : 'skip'))
  }

  async refreshSelfInfo(): Promise<SelfInfo> {
    this.selfInfo = await this.appStart()
    return this.selfInfo
  }

  getDeviceTime(): Promise<number> {
    return this.request(encode.getDeviceTime(), (f) => (f.code === Resp.CurrTime ? done(f.time) : 'skip'))
  }

  /** The firmware refuses to move its clock backwards; that is not an error worth surfacing. */
  async syncDeviceTime(): Promise<void> {
    try {
      await this.ok(encode.setDeviceTime(Math.floor(Date.now() / 1000)))
    } catch (e) {
      if (!(e instanceof MeshCoreError && e.code === 6)) throw e
    }
  }

  getBattAndStorage(): Promise<BattAndStorage> {
    return this.request(encode.getBattAndStorage(), (f) => (f.code === Resp.BattAndStorage ? done(f.batt) : 'skip'))
  }

  getStats<T extends DeviceStats>(type: (typeof StatsType)[keyof typeof StatsType]): Promise<T> {
    return this.request(encode.getStats(type), (f) =>
      f.code === Resp.Stats && f.stats.type === type ? done(f.stats as T) : 'skip',
    )
  }

  setAdvertName = (name: string) => this.ok(encode.setAdvertName(name))
  setAdvertLatLon = (lat: number, lon: number) => this.ok(encode.setAdvertLatLon(lat, lon))
  setTxPower = (dbm: number) => this.ok(encode.setTxPower(dbm))
  setRadioParams = (freqMhz: number, bwKhz: number, sf: number, cr: number, clientRepeat?: boolean) =>
    this.ok(encode.setRadioParams(freqMhz, bwKhz, sf, cr, clientRepeat))
  setOtherParams = (p: Parameters<typeof encode.setOtherParams>[0]) => this.ok(encode.setOtherParams(p))
  setTuningParams = (rxDelayBase: number, airtimeFactor: number) =>
    this.ok(encode.setTuningParams(rxDelayBase, airtimeFactor))
  setDevicePin = (pin: number) => this.ok(encode.setDevicePin(pin))
  setPathHashMode = (mode: number) => this.ok(encode.setPathHashMode(mode))
  setAutoAddConfig = (config: number, maxHops: number) => this.ok(encode.setAutoAddConfig(config, maxHops))
  setCustomVar = (name: string, value: string) => this.ok(encode.setCustomVar(name, value))
  setFloodScopeKey = (key: Uint8Array | null) => this.ok(encode.setFloodScopeKey(key))
  setFloodUnscoped = () => this.ok(encode.setFloodUnscoped())
  setDefaultFloodScope = (scope: FloodScope | null) => this.ok(encode.setDefaultFloodScope(scope))
  sendSelfAdvert = (flood: boolean) => this.ok(encode.sendSelfAdvert(flood))
  importPrivateKey = (key: Uint8Array) => this.ok(encode.importPrivateKey(key), 10000)

  getTuningParams(): Promise<{ rxDelayBase: number; airtimeFactor: number }> {
    return this.request(encode.getTuningParams(), (f) =>
      f.code === Resp.TuningParams ? done({ rxDelayBase: f.rxDelayBase, airtimeFactor: f.airtimeFactor }) : 'skip',
    )
  }

  getAutoAddConfig(): Promise<{ config: number; maxHops: number }> {
    return this.request(encode.getAutoAddConfig(), (f) =>
      f.code === Resp.AutoAddConfig ? done({ config: f.config, maxHops: f.maxHops }) : 'skip',
    )
  }

  getCustomVars(): Promise<Record<string, string>> {
    return this.request(encode.getCustomVars(), (f) => (f.code === Resp.CustomVars ? done(f.vars) : 'skip'))
  }

  getDefaultFloodScope(): Promise<FloodScope | null> {
    return this.request(encode.getDefaultFloodScope(), (f) =>
      f.code === Resp.DefaultFloodScope ? done(f.scope) : 'skip',
    )
  }

  getAllowedRepeatFreq(): Promise<FreqRange[]> {
    return this.request(encode.getAllowedRepeatFreq(), (f) =>
      f.code === Resp.AllowedRepeatFreq ? done(f.ranges) : 'skip',
    )
  }

  exportPrivateKey(): Promise<Uint8Array> {
    return this.request(encode.exportPrivateKey(), (f) => (f.code === Resp.PrivateKey ? done(f.key) : 'skip'))
  }

  /** Runs a CLI command on the companion itself (firmware v14+). */
  runCliCommand(text: string): Promise<string> {
    return this.request(encode.runCliCommand(text), (f) => (f.code === Resp.CliReply ? done(f.text) : 'skip'), 10000)
  }

  async sign(data: Uint8Array): Promise<Uint8Array> {
    const maxLen = await this.request(encode.signStart(), (f) => (f.code === Resp.SignStart ? done(f.maxLen) : 'skip'))
    if (data.length > maxLen) throw new MeshCoreError(`Data is larger than the device limit of ${maxLen} bytes`)
    for (let i = 0; i < data.length; i += 128) await this.ok(encode.signData(data.subarray(i, i + 128)))
    return this.request(encode.signFinish(), (f) => (f.code === Resp.Signature ? done(f.signature) : 'skip'))
  }

  /** Reboot drops the link without a reply. */
  async reboot() {
    await this.transport.send(encode.reboot())
  }

  async factoryReset() {
    await this.transport.send(encode.factoryReset())
  }

  // ---------------------------------------------------------------------------
  // Contacts
  // ---------------------------------------------------------------------------

  getContacts(since?: number): Promise<{ contacts: Contact[]; mostRecentLastMod: number }> {
    const contacts: Contact[] = []
    return this.request(
      encode.getContacts(since),
      (f) => {
        if (f.code === Resp.ContactsStart) return 'more'
        if (f.code === Resp.Contact) {
          contacts.push(f.contact)
          return 'more'
        }
        if (f.code === Resp.EndOfContacts) return done({ contacts, mostRecentLastMod: f.mostRecentLastMod })
        return 'skip'
      },
      8000,
    )
  }

  getContactByKey(publicKey: Uint8Array): Promise<Contact> {
    return this.request(encode.getContactByKey(publicKey), (f) => (f.code === Resp.Contact ? done(f.contact) : 'skip'))
  }

  addOrUpdateContact = (c: Contact) => this.ok(encode.addUpdateContact(c))
  removeContact = (publicKey: Uint8Array) => this.ok(encode.removeContact(publicKey))
  resetPath = (publicKey: Uint8Array) => this.ok(encode.resetPath(publicKey))
  shareContact = (publicKey: Uint8Array) => this.ok(encode.shareContact(publicKey))
  importContact = (advert: Uint8Array) => this.ok(encode.importContact(advert))

  exportContact(publicKey?: Uint8Array): Promise<Uint8Array> {
    return this.request(encode.exportContact(publicKey), (f) => (f.code === Resp.ExportContact ? done(f.advert) : 'skip'))
  }

  getAdvertPath(publicKey: Uint8Array): Promise<AdvertPathInfo> {
    return this.request(encode.getAdvertPath(publicKey), (f) => (f.code === Resp.AdvertPath ? done(f.path) : 'skip'))
  }

  // ---------------------------------------------------------------------------
  // Channels
  // ---------------------------------------------------------------------------

  getChannel(idx: number): Promise<ChannelInfo | null> {
    return this.request(encode.getChannel(idx), (f) => {
      if (f.code === Resp.ChannelInfo) return done(f.channel)
      if (f.code === Resp.Err) return done(null)
      return 'skip'
    })
  }

  async getChannels(max = this.deviceInfo?.maxChannels ?? 8): Promise<ChannelInfo[]> {
    const out: ChannelInfo[] = []
    for (let i = 0; i < max; i++) {
      const ch = await this.getChannel(i)
      if (!ch) break
      out.push(ch)
    }
    return out
  }

  setChannel = (idx: number, name: string, secret: Uint8Array) => this.ok(encode.setChannel(idx, name, secret), 8000)
  deleteChannel = (idx: number) => this.setChannel(idx, '', new Uint8Array(16))

  // ---------------------------------------------------------------------------
  // Messaging
  // ---------------------------------------------------------------------------

  sendText(pubKey: Uint8Array, text: string, attempt = 0, txtType = 0, timestamp = nowSecs()): Promise<SentResult> {
    return this.request(encode.sendTxtMsg(txtType, attempt, timestamp, pubKey, text), (f) =>
      f.code === Resp.Sent ? done(f.sent) : 'skip',
    )
  }

  sendChannelText(channelIdx: number, text: string, timestamp = nowSecs()) {
    return this.ok(encode.sendChannelTxtMsg(channelIdx, timestamp, text))
  }

  sendChannelData(channelIdx: number, dataType: number, payload: Uint8Array) {
    return this.ok(encode.sendChannelData(channelIdx, dataType, payload))
  }

  /** One SYNC_NEXT_MESSAGE. Returns false when the queue is empty. */
  private async syncNext(): Promise<boolean> {
    const f = await this.request(encode.syncNextMessage(), (f) => {
      switch (f.code) {
        case Resp.ContactMsgRecv:
        case Resp.ContactMsgRecvV3:
        case Resp.ChannelMsgRecv:
        case Resp.ChannelMsgRecvV3:
        case Resp.ChannelDataRecv:
        case Resp.NoMoreMessages:
          return done(f)
        default:
          return 'skip'
      }
    })
    if (f.code === Resp.NoMoreMessages) return false
    if (f.code === Resp.ContactMsgRecv || f.code === Resp.ContactMsgRecvV3) this.emit({ type: 'contactMessage', msg: f.msg })
    else if (f.code === Resp.ChannelMsgRecv || f.code === Resp.ChannelMsgRecvV3)
      this.emit({ type: 'channelMessage', msg: f.msg })
    else if (f.code === Resp.ChannelDataRecv) this.emit({ type: 'channelData', data: f.data })
    return true
  }

  /** Pull every queued message off the radio. Safe to call repeatedly; overlapping calls coalesce. */
  /** Pulls every waiting message. Resolves once the radio has none left, also when a pull was already under way. */
  drainMessages(): Promise<void> {
    if (this.draining) {
      this.drainAgain = true
      return this.draining
    }
    const run = this.pullMessages().finally(() => {
      if (this.draining === run) this.draining = null
    })
    this.draining = run
    return run
  }

  private async pullMessages() {
    try {
      do {
        this.drainAgain = false
        while (!this.closed && (await this.syncNext())) {
          /* keep pulling */
        }
      } while (this.drainAgain && !this.closed)
    } catch (e) {
      if (!this.closed) console.warn('Message sync stopped', e)
    }
  }

  // ---------------------------------------------------------------------------
  // Remote nodes (repeaters, room servers, sensors)
  // ---------------------------------------------------------------------------

  login(pubKey: Uint8Array, password: string): Promise<LoginResult> {
    const prefix = pubKey.subarray(0, 6)
    return this.remoteRequest(
      encode.sendLogin(pubKey, password),
      (f) =>
        (f.code === Push.LoginSuccess || f.code === Push.LoginFail) && bytesEqual(f.login.pubKeyPrefix, prefix, 6)
          ? f.login
          : undefined,
      5000,
    )
  }

  logout = (pubKey: Uint8Array) => this.ok(encode.logout(pubKey))

  async hasConnection(pubKey: Uint8Array): Promise<boolean> {
    try {
      await this.ok(encode.hasConnection(pubKey))
      return true
    } catch (e) {
      if (e instanceof MeshCoreError && e.code === 2) return false
      throw e
    }
  }

  async getStatus(pubKey: Uint8Array): Promise<RepeaterStatus> {
    const prefix = pubKey.subarray(0, 6)
    const data = await this.remoteRequest(encode.sendStatusReq(pubKey), (f) =>
      f.code === Push.StatusResponse && bytesEqual(f.pubKeyPrefix, prefix, 6) ? f.data : undefined,
    )
    return parseRepeaterStatus(data)
  }

  getTelemetry(pubKey: Uint8Array): Promise<Uint8Array> {
    const prefix = pubKey.subarray(0, 6)
    return this.remoteRequest(encode.sendTelemetryReq(pubKey), (f) =>
      f.code === Push.TelemetryResponse && bytesEqual(f.pubKeyPrefix, prefix, 6) ? f.lpp : undefined,
    )
  }

  /** Telemetry of the connected companion itself. */
  getSelfTelemetry(): Promise<Uint8Array> {
    const w = this.waitPush((f) => (f.code === Push.TelemetryResponse ? f.lpp : undefined), 5000)
    this.transport.send(encode.sendTelemetryReq()).catch((e) => w.cancel(e))
    this.emit({ type: 'traffic', dir: 'tx', bytes: encode.sendTelemetryReq() })
    return w.promise
  }

  binaryRequest(pubKey: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    return this.remoteRequest(encode.sendBinaryReq(pubKey, data), (f, sent) =>
      f.code === Push.BinaryResponse && sent && f.tag === sent.tag ? f.data : undefined,
    )
  }

  async getNeighbours(
    pubKey: Uint8Array,
    opts: { count?: number; offset?: number; orderBy?: number; prefixLen?: number } = {},
  ): Promise<{ total: number; neighbours: Neighbour[] }> {
    const { count = 20, offset = 0, orderBy = 0, prefixLen = 6 } = opts
    const req = new Writer()
      .u8(BinaryReq.GetNeighbours)
      .u8(0)
      .u8(count)
      .u16(offset)
      .u8(orderBy)
      .u8(prefixLen)
      .bytes(randomBytes(4))
      .toBytes()
    const r = new Reader(await this.binaryRequest(pubKey, req))
    const total = r.u16()
    const n = r.u16()
    const neighbours: Neighbour[] = []
    for (let i = 0; i < n && r.remaining >= prefixLen + 5; i++) {
      neighbours.push({ pubKeyPrefix: r.bytes(prefixLen), heardSecondsAgo: r.u32(), snr: r.i8() / 4 })
    }
    return { total, neighbours }
  }

  async getAccessList(pubKey: Uint8Array): Promise<Array<{ pubKeyPrefix: Uint8Array; permissions: number }>> {
    const req = new Writer().u8(BinaryReq.GetAccessList).u8(0).u8(0).toBytes()
    const r = new Reader(await this.binaryRequest(pubKey, req))
    const out: Array<{ pubKeyPrefix: Uint8Array; permissions: number }> = []
    while (r.remaining >= 7) out.push({ pubKeyPrefix: r.bytes(6), permissions: r.u8() })
    return out
  }

  /** A web room's answer to what it has on: see parseRoomFeatures. Rooms on other firmware don't answer. */
  getWebFeatures(pubKey: Uint8Array): Promise<Uint8Array> {
    return this.binaryRequest(pubKey, new Writer().u8(BinaryReq.GetWebFeatures).bytes(randomBytes(4)).toBytes())
  }

  discoverPath(pubKey: Uint8Array): Promise<PathDiscoveryResult> {
    const prefix = pubKey.subarray(0, 6)
    return this.remoteRequest(
      encode.sendPathDiscoveryReq(pubKey),
      (f) => (f.code === Push.PathDiscoveryResponse && bytesEqual(f.result.pubKeyPrefix, prefix, 6) ? f.result : undefined),
      5000,
    )
  }

  /** Trace a route. `path` is the concatenated hop hashes; hashSize is 1, 2 or 4 bytes. */
  tracePath(path: Uint8Array, hashSize = 1): Promise<TraceResult> {
    const tag = new DataView(randomBytes(4).buffer).getUint32(0, true)
    const auth = 0
    const flags = hashSize === 4 ? 2 : hashSize === 2 ? 1 : 0
    return this.remoteRequest(
      encode.sendTracePath(tag, auth, flags, path),
      (f) => (f.code === Push.TraceData && f.trace.tag === tag ? f.trace : undefined),
      3000,
    )
  }

  /** Send a CLI command to a repeater/room server you are logged in to as admin. The reply arrives as a contact message. */
  sendCliCommand(pubKey: Uint8Array, command: string, timestamp = nowSecs()): Promise<SentResult> {
    return this.sendText(pubKey, command, 0, 1, timestamp)
  }
}

export function parseRepeaterStatus(data: Uint8Array): RepeaterStatus {
  const r = new Reader(data)
  return {
    battMilliVolts: r.u16(),
    txQueueLen: r.u16(),
    noiseFloor: r.i16(),
    lastRssi: r.i16(),
    packetsRecv: r.u32(),
    packetsSent: r.u32(),
    airTimeSecs: r.u32(),
    upTimeSecs: r.u32(),
    sentFlood: r.u32(),
    sentDirect: r.u32(),
    recvFlood: r.u32(),
    recvDirect: r.u32(),
    errEvents: r.u16(),
    lastSnr: r.i16() / 4,
    directDups: r.u16(),
    floodDups: r.u16(),
    rxAirTimeSecs: r.remaining >= 4 ? r.u32() : undefined,
    recvErrors: r.remaining >= 4 ? r.u32() : undefined,
  }
}

export const nowSecs = () => Math.floor(Date.now() / 1000)
