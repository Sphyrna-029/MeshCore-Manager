#!/usr/bin/env node
// Mock MeshCore companion radio over TCP, for developing and testing the client without hardware.
// Speaks the companion protocol: frames in are '<' + u16le length + payload, frames out are '>' + u16le length + payload.
//
//   node scripts/mock-radio.mjs [port]      (default 5000)
//
// Then connect from the app with Wi-Fi/TCP to 127.0.0.1 and that port.
// Contacts, channels and traffic are made up. Password "admin" logs in as admin on repeaters and rooms, an empty password
// as guest (read only on rooms), and "hello" as a member who can post. As the Web Room's admin, the client's page editor
// can change the pages the room serves, and its settings change who may read them and who is on its list of users.
// The Web Room has a forum at /b, with a few topics in it to start with.

import net from 'node:net'
import crypto from 'node:crypto'
import { createRegionNode } from './region-firmware.mjs'
import { createForum } from './mock-forum.mjs'
import { createMailbox } from './mock-mailbox.mjs'
import { createRoomAdmin, FORUM_OFF_PAGE, MEMBERS_ONLY_PAGE, PAGES_OFF_PAGE } from './mock-room-admin.mjs'

const PORT = Number(process.argv[2] ?? 5000)

const Cmd = {
  AppStart: 1, SendTxtMsg: 2, SendChannelTxtMsg: 3, GetContacts: 4, GetDeviceTime: 5, SetDeviceTime: 6, SendSelfAdvert: 7,
  SetAdvertName: 8, AddUpdateContact: 9, SyncNextMessage: 10, SetRadioParams: 11, SetRadioTxPower: 12, ResetPath: 13,
  SetAdvertLatLon: 14, RemoveContact: 15, ShareContact: 16, ExportContact: 17, ImportContact: 18, Reboot: 19,
  GetBattAndStorage: 20, SetTuningParams: 21, DeviceQuery: 22, ExportPrivateKey: 23, ImportPrivateKey: 24, SendLogin: 26,
  SendStatusReq: 27, HasConnection: 28, Logout: 29, GetContactByKey: 30, GetChannel: 31, SetChannel: 32, SignStart: 33,
  SignData: 34, SignFinish: 35, SendTracePath: 36, SetDevicePin: 37, SetOtherParams: 38, SendTelemetryReq: 39,
  GetCustomVars: 40, SetCustomVar: 41, GetAdvertPath: 42, GetTuningParams: 43, SendBinaryReq: 50, FactoryReset: 51,
  SendPathDiscoveryReq: 52, SetFloodScopeKey: 54, GetStats: 56, SetAutoAddConfig: 58, GetAutoAddConfig: 59,
  GetAllowedRepeatFreq: 60, SetPathHashMode: 61, SendChannelData: 62, SetDefaultFloodScope: 63, GetDefaultFloodScope: 64,
  RunCliCommand: 66,
}
const Resp = {
  Ok: 0, Err: 1, ContactsStart: 2, Contact: 3, EndOfContacts: 4, SelfInfo: 5, Sent: 6, CurrTime: 9, NoMoreMessages: 10,
  ExportContact: 11, BattAndStorage: 12, DeviceInfo: 13, PrivateKey: 14, ContactMsgRecvV3: 16, ChannelMsgRecvV3: 17,
  ChannelInfo: 18, SignStart: 19, Signature: 20, CustomVars: 21, AdvertPath: 22, TuningParams: 23, Stats: 24,
  AutoAddConfig: 25, AllowedRepeatFreq: 26, DefaultFloodScope: 28, CliReply: 29,
}
const Push = {
  Advert: 0x80, PathUpdated: 0x81, SendConfirmed: 0x82, MsgWaiting: 0x83, LoginSuccess: 0x85, LoginFail: 0x86,
  StatusResponse: 0x87, LogRxData: 0x88, TraceData: 0x89, NewAdvert: 0x8a, TelemetryResponse: 0x8b, BinaryResponse: 0x8c,
  PathDiscoveryResponse: 0x8d, ContactDeleted: 0x8f,
}
const ERR_UNSUPPORTED = 1
const ERR_NOT_FOUND = 2
const ERR_ILLEGAL_ARG = 6

// ---------------------------------------------------------------------------
// Byte helpers

class W {
  constructor() { this.parts = [] }
  u8(v) { this.parts.push(Buffer.of(v & 0xff)); return this }
  i8(v) { const b = Buffer.alloc(1); b.writeInt8(Math.max(-128, Math.min(127, Math.round(v)))); this.parts.push(b); return this }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff); this.parts.push(b); return this }
  i16(v) { const b = Buffer.alloc(2); b.writeInt16LE(Math.round(v)); this.parts.push(b); return this }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(Math.round(v)); this.parts.push(b); return this }
  bytes(b) { this.parts.push(Buffer.from(b)); return this }
  cstr(s, n) { const b = Buffer.alloc(n); Buffer.from(s, 'utf8').copy(b, 0, 0, n - 1); this.parts.push(b); return this }
  str(s) { this.parts.push(Buffer.from(s, 'utf8')); return this }
  get() { return Buffer.concat(this.parts) }
}
const w = () => new W()
const cstrAt = (buf, off, n) => { const s = buf.subarray(off, off + n); const z = s.indexOf(0); return (z < 0 ? s : s.subarray(0, z)).toString('utf8') }
const now = () => Math.floor(Date.now() / 1000)
const sha256 = (b) => crypto.createHash('sha256').update(b).digest()
const keyFor = (seed, firstByte) => { const k = sha256(Buffer.from(seed)); k[0] = firstByte; return k }

// ---------------------------------------------------------------------------
// Radio state

const AUCKLAND = { lat: -36.8485, lon: 174.7633 }
const self = {
  name: 'Mock Radio',
  publicKey: keyFor('self', 0xd4),
  privateKey: crypto.randomBytes(64),
  advType: 1,
  txPower: 20,
  maxTxPower: 22,
  lat: AUCKLAND.lat,
  lon: AUCKLAND.lon,
  multiAcks: 0,
  advertLocPolicy: 1,
  telemetry: 0,
  manualAddContacts: 1,
  freq: 917.375,
  bw: 62.5,
  sf: 7,
  cr: 5,
  clientRepeat: 0,
  pathHashMode: 0,
  blePin: 123456,
  tuning: { rxDelay: 0, af: 1 },
  autoAdd: { config: 0x1e, maxHops: 0 },
  customVars: { gps: '0', gps_interval: '900' },
  floodScope: null,
}

const contact = (name, type, seed, first, path, loc, advAgo) => ({
  publicKey: keyFor(seed, first), type, flags: 0, outPathLen: path === null ? 0xff : path.length,
  outPath: Buffer.from(path ?? []), name, lastAdvert: now() - advAgo, lat: loc?.lat ?? 0, lon: loc?.lon ?? 0, lastMod: now(),
})

const contacts = [
  // Walks a loop around town (see walkerAt): her adverts and telemetry carry where she is, for node tracking.
  // Alice and Harbour flood with 2-byte path hashes; everyone else with 1 byte.
  { ...contact('Alice', 1, 'alice', 0xa1, [0x3a], { lat: -36.8705, lon: 174.7762 }, 120), moving: true, hashMode: 1 },
  contact('Bob', 1, 'bob', 0xb0, null, { lat: -36.9021, lon: 174.8203 }, 1800),
  contact('Ridge Repeater', 2, 'ridge', 0x3a, [], { lat: -36.9104, lon: 174.6931 }, 300),
  { ...contact('Harbour Repeater', 2, 'harbour', 0x7c, [0x3a], { lat: -36.8402, lon: 174.8115 }, 900), hashMode: 1 },
  contact('Town Room', 3, 'room', 0x52, [0x3a], { lat: -36.8521, lon: 174.7645 }, 3600),
  // Runs the web pages firmware and is a direct neighbour: it answers "GET /path" with a page (see webPages).
  contact('Web Room', 3, 'webroom', 0x5e, [], { lat: -36.8611, lon: 174.7702 }, 900),
  contact('Weather Station', 4, 'weather', 0xe7, [0x9d, 0x7c], { lat: -36.7932, lon: 174.7511 }, 7200),
  // Shares Ridge's one-byte prefix, far to the south-east: routes through 3a are ambiguous.
  contact('Summit Repeater', 2, 'summit', 0x3a, null, { lat: -37.0612, lon: 175.1307 }, 2400),
  // Has never shared a location.
  contact('Hilltop Repeater', 2, 'hilltop', 0x9d, [], null, 600),
  // Not heard for a long time, for contact cleanup. They never advertise.
  { ...contact('Old Hiker', 1, 'hiker', 0x61, [0x3a, 0x7c], null, 86400 * 45), stale: true },
  { ...contact('Festival Repeater', 2, 'festival', 0x44, null, { lat: -36.95, lon: 174.9 }, 86400 * 200), stale: true },
  { ...contact('Bush Sensor', 4, 'bushsensor', 0x88, [0x7c, 0x9d, 0x3a], null, 86400 * 95), stale: true },
  { ...contact('Test Board', 1, 'testboard', 0x15, null, null, 86400 * 400), stale: true },
  { ...contact('Visitor', 1, 'visitor', 0x2e, [0x3a], null, 86400 * 12), stale: true },
]
/** A page's chunks with {bytes} replaced by the page's own size: its chunks' text, as the client counts it. */
function withSize(chunks) {
  let n = 0
  for (;;) {
    const out = chunks.map((c) => c.replace('{bytes}', String(n)))
    const size = out.reduce((sum, c) => sum + Buffer.byteLength(c), 0)
    if (size === n) return out
    n = size
  }
}

// Pages the mock Web Room serves. "/" is the page the T-Beam firmware serves, plus a link to an HTML demo.
const webPages = {
  '/': withSize([
    '%theme bg=#0f1f17 fg=#e6efe4 accent=#7ee2a8 font=mono\n# MeshCore Pages\nHello, world.',
    'This page is {bytes} bytes in 3 packets.',
    '## Say hi\nLeave a note in Chat, or post in the forum.\n=> /b Forum\n=> meshcore.io MeshCore\n=> /html The HTML version\n=> / Load it again',
  ]),
  '/html': [
    '<h1>Hut weather</h1><p>Temp <b>-3&deg;C</b>, wind NW 30 km/h, gusts 52.</p>',
    '<ul><li>Snow: 10 cm overnight</li><li>Solar: 81%</li></ul><p><a href="/">Home</a> · <a href="docs.meshcore.io">Docs</a></p>',
  ],
}
const byPrefix = (p) => contacts.find((c) => c.publicKey.subarray(0, p.length).equals(p))
// A node floods with its own path hash size: each repeater that relays the packet adds that many bytes of its key.
const hashSize = (c) => (c.hashMode ?? 0) + 1
const pathLenOf = (hops, size) => ((size - 1) << 6) | hops
const widePath = (hops, size) => Buffer.concat(hops.map((h) => (byPrefix(Buffer.of(h))?.publicKey ?? Buffer.alloc(32, h)).subarray(0, size)))
// The radio keeps the path of the last advert heard from each node, from before the app connected too.
const advertHops = (c) => (c.outPathLen === 0xff ? [0x3a, 0x7c] : [...c.outPath].reverse())
for (const c of contacts) if (!c.stale) c.advertPath = { pathLen: pathLenOf(advertHops(c).length, hashSize(c)), path: widePath(advertHops(c), hashSize(c)) }
const discoverable = contact('Carol', 1, 'carol', 0xc4, [0x7c], { lat: -36.8811, lon: 174.7408 }, 0)

const PUBLIC_SECRET = Buffer.from('8b3387e9c5cdea6ac9e5edbaa115cd72', 'hex')
const MAX_CHANNELS = 8
const channels = Array.from({ length: MAX_CHANNELS }, () => ({ name: '', secret: Buffer.alloc(16) }))
channels[0] = { name: 'Public', secret: PUBLIC_SECRET }
channels[1] = { name: '#test', secret: sha256(Buffer.from('#test')).subarray(0, 16) }

const logins = new Map() // keyHex -> admin bool
const roles = new Map() // keyHex -> 0 guest (read only), 2 member, 3 admin, as a room's login answer says

// Each repeater's regions (flood scopes). Ridge has more than fit in one console reply; Summit runs firmware from before
// regions; the rest start with none.
const regionNodes = new Map([
  ['Ridge Repeater', createRegionNode({
    tree: [
      ['nz', null, true], ['auckland', 'nz', true], ['north-shore', 'auckland', true], ['west-auckland', 'auckland', true],
      ['south-auckland', 'auckland', true], ['east-auckland', 'auckland', true], ['central-auckland', 'auckland', true],
      ['waiheke', 'auckland', false], ['waikato', 'nz', true], ['northland', 'nz', true], ['coromandel', 'nz', false],
      ['au', null, false],
    ],
    home: 'auckland',
    defaultScope: 'auckland',
  })],
  ['Harbour Repeater', createRegionNode({ tree: [['nz', null, true], ['auckland', 'nz', true]] })],
])
const regionsOf = (c) => {
  if (!regionNodes.has(c.name)) regionNodes.set(c.name, createRegionNode())
  return regionNodes.get(c.name)
}
let noise = -112
const stats = { recv: 1840, sent: 233, sentFlood: 120, sentDirect: 113, recvFlood: 1530, recvDirect: 310, start: Date.now() }

// ---------------------------------------------------------------------------
// Over-the-air packets for the RX log

function encryptGroup(secret, plain) {
  const padded = Buffer.alloc(Math.ceil(plain.length / 16) * 16)
  plain.copy(padded)
  const c = crypto.createCipheriv('aes-128-ecb', secret, null)
  c.setAutoPadding(false)
  const cipher = Buffer.concat([c.update(padded), c.final()])
  const key32 = Buffer.alloc(32)
  secret.copy(key32)
  const mac = crypto.createHmac('sha256', key32).update(cipher).digest().subarray(0, 2)
  return Buffer.concat([Buffer.of(sha256(secret)[0]), mac, cipher])
}

function groupPacket(secret, ts, sender, text, hops) {
  const plain = w().u32(ts).u8(0).str(`${sender}: ${text}`).get()
  return w().u8((5 << 2) | 1).u8(hops.length).bytes(hops).bytes(encryptGroup(secret, plain)).get()
}

function advertPacket(c, hops) {
  const flags = c.type | (c.lat ? 0x10 : 0) | 0x80
  const p = w().bytes(c.publicKey).u32(now()).bytes(Buffer.alloc(64)).u8(flags)
  if (c.lat) p.i32(c.lat * 1e6).i32(c.lon * 1e6)
  p.str(c.name)
  const size = hashSize(c)
  return w().u8((4 << 2) | 1).u8(pathLenOf(hops.length, size)).bytes(widePath(hops, size)).bytes(p.get()).get()
}

// ---------------------------------------------------------------------------
// Frame builders

const contactFrame = (code, c) => {
  const path = Buffer.alloc(64)
  c.outPath.copy(path)
  return w().u8(code).bytes(c.publicKey).u8(c.type).u8(c.flags).u8(c.outPathLen).bytes(path).cstr(c.name, 32)
    .u32(c.lastAdvert).i32(c.lat * 1e6).i32(c.lon * 1e6).u32(c.lastMod).get()
}
const ok = () => Buffer.of(Resp.Ok)
const err = (code) => Buffer.of(Resp.Err, code)
const sent = (tag, flood, timeout = 3000) => w().u8(Resp.Sent).u8(flood ? 1 : 0).u32(tag).u32(timeout).get()
const newTag = () => crypto.randomBytes(4).readUInt32LE(0)

function statusData() {
  const up = Math.floor((Date.now() - stats.start) / 1000) + 86400 * 3 + 5123
  return w().u16(4087).u16(0).i16(noise).i16(-94).u32(stats.recv).u32(stats.sent).u32(1432).u32(up)
    .u32(stats.sentFlood).u32(stats.sentDirect).u32(stats.recvFlood).u32(stats.recvDirect).u16(2).i16(7.25 * 4)
    .u16(14).u16(380).u32(9120).u32(3).get()
}

/** Where a walking contact is: a loop of about 1.8 km across, once every 10 minutes. */
function walkerAt(ms) {
  const t = (ms / 600_000) * 2 * Math.PI
  return { lat: -36.8705 + 0.008 * Math.sin(t), lon: 174.7762 + 0.01 * Math.cos(t) }
}

/** What a sensor reads at a time: a daily temperature cycle, humidity against it, slow pressure, a draining battery. */
function weatherAt(ms) {
  const day = (ms / 86_400_000) * 2 * Math.PI
  const jitter = (n) => (Math.sin(ms / 997_000) + Math.sin(ms / 2_131_000)) * n
  const temp = 16 + 4 * Math.sin(day - Math.PI / 2 - 0.6) + jitter(0.3)
  return {
    temp,
    humidity: Math.min(100, Math.max(0, 72 - 3 * (temp - 16) + jitter(1))),
    pressure: 1013 + 4 * Math.sin(ms / (3 * 86_400_000) * 2 * Math.PI) + jitter(0.2),
    battery: 4.1 - ((ms / 3_600_000) % 72) * 0.004,
  }
}

function telemetry(c) {
  const v = Buffer.alloc(2); v.writeUInt16BE(Math.round((c?.type === 4 ? weatherAt(Date.now()).battery : 4.08) * 100))
  const lpp = w().u8(1).u8(116).bytes(v) // big-endian per Cayenne
  if (c?.moving) {
    // Cayenne GPS: latitude and longitude in 0.0001°, altitude in 0.01 m, each a signed 24-bit big-endian number.
    const { lat, lon } = walkerAt(Date.now())
    const g = Buffer.alloc(9)
    g.writeIntBE(Math.round(lat * 1e4), 0, 3)
    g.writeIntBE(Math.round(lon * 1e4), 3, 3)
    g.writeIntBE(4200, 6, 3) // 42 m
    lpp.u8(1).u8(136).bytes(g)
  }
  if (!c || c.type === 4) {
    const x = weatherAt(Date.now())
    const t = Buffer.alloc(2); t.writeInt16BE(Math.round(x.temp * 10))
    lpp.u8(2).u8(103).bytes(t).u8(2).u8(104).u8(Math.round(x.humidity * 2))
    const p = Buffer.alloc(2); p.writeUInt16BE(Math.round(x.pressure * 10))
    lpp.u8(2).u8(115).bytes(p)
  }
  return lpp.get()
}

// Pages the Web Room's admin added (web.put), in its 5 slots, and an upload in progress. As the room firmware: a page's
// chunks go in order, and it changes when the last one arrives. An added page takes the place of a built-in one.
const WEB_MAX_PAGES = 32 // as the T-Beam (ESP32) firmware
const webSlots = Array(WEB_MAX_PAGES).fill(null) // { path, chunks }
const webStage = { path: '', total: 0, count: 0, chunks: [] }
const storedPage = (path) => webSlots.find((s) => s?.path === path)
const servedPage = (path) => storedPage(path)?.chunks ?? webPages[path]
const pageBytes = (chunks) => chunks.reduce((sum, c) => sum + Buffer.byteLength(c), 0)

// The Web Room's settings and users. On its list to start with: Alice (a member) and Bob (read only), someone blocked,
// and two people logged in now who aren't on it: one with the room password, one as a guest.
const roomAdmin = createRoomAdmin({ storedCount: () => webSlots.filter(Boolean).length, maxPages: WEB_MAX_PAGES, mailCount: () => mailbox.count() })
// The Web Room's mailbox, with messages from Alice and others waiting for you: the room gives them to you when you log in.
const mailbox = createMailbox()
{
  const hex16 = (k) => k.subarray(0, 8).toString('hex')
  const keyHex = (name) => contacts.find((c) => c.name === name).publicKey.toString('hex')
  const waiting = [
    ['Old Hiker', 26 * 60, 'Left the gate code in the hut logbook. Back Thursday if the weather holds.'],
    ['Visitor', 5 * 60, 'Thanks for the tip! Heard you from the ridge at -112 dBm on the stock antenna.'],
    ['Alice', 2 * 60, 'Are you coming to range day on Sunday? I can bring my spare antenna for you to try.'],
  ]
  for (const [name, mins, text] of waiting) mailbox.leave(`POST /m ${hex16(self.publicKey)} ${text}`, keyHex(name), 2, Math.floor(Date.now() / 1000 - mins * 60), '')
}
{
  const keyOf = (name) => contacts.find((c) => c.name === name).publicKey
  const made = (hex, seed) => Buffer.concat([Buffer.from(hex, 'hex'), keyFor(seed, 0).subarray(hex.length / 2)])
  const ago = (min) => Math.floor(Date.now() / 1000) - min * 60
  roomAdmin.users.push(
    { key: keyOf('Alice'), role: 2, blocked: false, listed: true, seen: ago(12) },
    { key: keyOf('Bob'), role: 1, blocked: false, listed: true, seen: 0 },
    { key: made('bad0beef', 'spam'), role: 0, blocked: true, listed: true, seen: 0 },
    { key: made('c0ffee11', 'unknown'), role: 2, blocked: false, listed: false, seen: ago(26) },
    { key: made('d00d5eed', 'guest'), role: 0, blocked: false, listed: false, seen: ago(3) },
  )
}

/** An optional page path at the start of `args`: "/" when there is none. */
function webPath(args) {
  if (!args.startsWith('/')) return { path: '/', rest: args }
  const m = /^(\S+) ?([\s\S]*)$/.exec(args)
  return m[1].length > 24 ? null : { path: m[1], rest: m[2] }
}

function webCommand(cmd) {
  if (cmd.startsWith('web.put ')) {
    const at = webPath(cmd.slice(8))
    if (!at) return 'Err - a path is at most 24 characters'
    const m = /^(\d+)\/(\d+)([\n ])([\s\S]*)$/.exec(at.rest)
    if (!m) return 'Err - use web.put [/path] <i>/<n>, then the text on the next line'
    const { path } = at
    if (forum.parsePath(path)) return 'Err - /b and the paths under it are the forum'
    const i = Number(m[1])
    const n = Number(m[2])
    const body = m[3] === ' ' ? m[4].replace(/\\(n|\\)/g, (_, c) => (c === 'n' ? '\n' : '\\')) : m[4]
    const len = Buffer.byteLength(body)
    const slot = webSlots.findIndex((s) => s?.path === path)
    const free = webSlots.findIndex((s) => s === null)
    const refused = roomAdmin.uploadError(path, i, n, len)
    if (refused) return refused
    if (slot < 0 && free < 0) return `Err - the room has ${WEB_MAX_PAGES} pages already: web.rm one first`
    if (i > 1 && (path !== webStage.path || n !== webStage.total || i > webStage.count + 1)) {
      const same = path === webStage.path && n === webStage.total
      return `Err - send chunk ${same ? webStage.count + 1 : 1}/${n} of ${path} first`
    }
    webStage.chunks[i - 1] = body
    Object.assign(webStage, { path, total: n, count: i })
    if (i < n) return `OK - ${i}/${n}`
    const chunks = webStage.chunks.slice(0, n)
    webSlots[slot >= 0 ? slot : free] = { path, chunks }
    console.log(`Web Room: ${path} saved, ${n} chunk(s)`)
    const bytes = pageBytes(chunks)
    return `OK - saved ${path}, ${bytes} byte${bytes === 1 ? '' : 's'} in ${n} packet${n === 1 ? '' : 's'}`
  }
  if (/^web\.get( |$)/.test(cmd)) {
    const at = webPath(cmd.slice(8))
    if (!at) return 'Err - a path is at most 24 characters'
    const page = servedPage(at.path)
    const i = at.rest ? parseInt(at.rest, 10) : 1
    if (!page) return `Err - no page at ${at.path}`
    return i >= 1 && i <= page.length ? `${i}/${page.length}\n${page[i - 1]}` : `Err - ${at.path} has ${page.length} chunk${page.length === 1 ? '' : 's'}`
  }
  if (/^web\.list( \d+)?$/.test(cmd)) {
    // As the firmware: the pages from the from-th on, as many as fit in a 160-byte reply, then "more <k>" if any are left.
    const from = Number(cmd.slice(9) || 0)
    const stored = webSlots.filter(Boolean)
    const all = stored.map((s) => `${s.path} ${s.chunks.length} ${pageBytes(s.chunks)}`)
    for (const [path, chunks] of Object.entries(webPages)) if (!storedPage(path)) all.push(`${path} ${chunks.length} ${pageBytes(chunks)} built-in`)
    let reply = `${stored.length}/${WEB_MAX_PAGES} stored`
    for (let i = from; i < all.length; i++) {
      if (reply.length + 1 + all[i].length + 9 >= 160) return `${reply}\nmore ${i}`
      reply += `\n${all[i]}`
    }
    return reply
  }
  if (cmd.startsWith('web.rm ') || cmd === 'web.reset') {
    const path = cmd === 'web.reset' ? '/' : cmd.slice(7)
    const slot = webSlots.findIndex((s) => s?.path === path)
    if (slot < 0) return `Err - no added page at ${path}`
    webSlots[slot] = null
    if (webStage.path === path) webStage.total = webStage.count = 0
    return webPages[path] ? `OK - removed ${path}, serving the built-in page` : `OK - removed ${path}`
  }
  return 'Err - web commands: web.put, web.get, web.list, web.rm, web.reset, web.cfg, web.set'
}

// The Web Room's forum, as the firmware's: posts by people in the contacts (and one who isn't), and one of yours, from
// the last few days.
const forum = createForum()
{
  const by = (name) =>
    (name === 'You' ? self.publicKey : (contacts.find((c) => c.name === name)?.publicKey ?? Buffer.from('c0ffee11', 'hex'))).subarray(0, 4).toString('hex')
  const ago = (h) => Math.floor(Date.now() / 1000 - h * 3600)
  const seed = [
    [0, 'Bob', 70, 'Ridge repeater solar upgrade\nSwapped the 6 W panel for a 20 W one on Saturday. It held 4.1 V through two cloudy days.'],
    [1, 'Alice', 69, 'Nice! I hear it from the harbour now, SNR about 5.'],
    [1, 'Old Hiker', 66, 'Heard it from the summit track too, faint but clean.'],
    [1, 'Bob', 50, 'Next up is a better antenna. Anyone have a spare 5 dBi collinear?'],
    [1, 'You', 48, 'I have a 5.8 dBi one in a drawer. Yours if you want it, just bring a coax jumper to swap.'],
    [0, 'Alice', 30, 'Range day, Sunday 10am?\nMeet at the library car park. Bring a charged radio, a pen and something to write on.'],
    [2, 'Bob', 29, "I'll bring the car with the roof antenna."],
    [2, 'Unknown', 26, 'Count me in. First time, so go easy on me :)'],
    [2, 'Alice', 5, 'Map of the spots is on the **coverage** page. See you there!'],
    [0, 'Unknown', 3, 'Lost: blue T-Deck near the pier\nSticker of a fern on the back. Message me here if you find it.'],
  ]
  for (const [topic, name, h, text] of seed) forum.post(topic, by(name), ago(h), text)
}

/** The Web Room's forum commands, for its admin. */
function forumCommand(cmd) {
  if (cmd === 'forum') {
    const s = forum.stats()
    return `${s.topics} topic${s.topics === 1 ? '' : 's'}, ${s.posts} post${s.posts === 1 ? '' : 's'}, ${s.used} of 16384 bytes`
  }
  const rm = /^forum\.rm (\d+)(?: ([0-9a-f]{1,8}))?$/i.exec(cmd)
  if (rm) {
    const id = Number(rm[1])
    if (!forum.exists(id)) return `Err - no topic ${id}`
    if (rm[2] === undefined) {
      forum.removeTopic(id)
      return `OK - removed topic ${id}`
    }
    if (!forum.removePost(id, parseInt(rm[2], 16))) return `Err - no post at ${rm[2].padStart(8, '0')} in topic ${id}`
    return forum.exists(id) ? 'OK - removed the post' : `OK - removed topic ${id}`
  }
  if (cmd === 'forum.clear') {
    forum.clear()
    return 'OK - the forum is empty'
  }
  return cmd.startsWith('forum.rm') ? 'Err - use forum.rm <topic> [<post time in hex>]' : 'Err - forum commands: forum, forum.rm, forum.clear'
}

function cliReply(cmd, node) {
  // Only the room's admin may run commands; others get no reply, as from the firmware.
  if (node?.name === 'Web Room') {
    const room = node.publicKey.toString('hex')
    if (!logins.get(room)) return ''
    const reply =
      roomAdmin.command(cmd) ??
      mailbox.command(cmd) ??
      (cmd.startsWith('web.') ? webCommand(cmd) : /^forum(\.|$)/.test(cmd) ? forumCommand(cmd) : cliReply(cmd))
    // Taken off the list, or a password changed: logged out, as the firmware no longer knows us.
    if (!roomAdmin.has(self.publicKey)) {
      logins.delete(room)
      roles.delete(room)
    }
    return reply
  }
  const c = cmd.trim()
  if (node && /^region\b/.test(c) && node.name !== 'Summit Repeater') return regionsOf(node).command(c)
  if (c === 'ver') return 'v1.11.0-mock (Build: 13-Dec-2026)'
  if (c === 'clock') return `${new Date().toISOString().slice(11, 19)} - ${new Date().toISOString().slice(0, 10)} UTC`
  if (c === 'get radio') return `> ${self.freq},${self.bw},${self.sf},${self.cr}`
  if (c === 'get name') return '> Ridge Repeater'
  if (c === 'neighbors') return 'd4a1b2c3d4e5:120:30\n7c11223344aa:45:12'
  if (c === 'advert') return 'OK - Advert sent'
  if (c.startsWith('set ')) return 'OK'
  return 'Unknown command'
}

// ---------------------------------------------------------------------------
// Connection

const server = net.createServer((sock) => {
  console.log(`client connected from ${sock.remoteAddress}`)
  let buf = Buffer.alloc(0)
  const queue = [] // pending incoming messages for SYNC_NEXT_MESSAGE
  const timers = []
  const later = (ms, fn) => timers.push(setTimeout(fn, ms))
  const every = (ms, fn) => timers.push(setInterval(fn, ms))
  let alive = true

  const send = (frame) => {
    if (!alive) return
    const hdr = Buffer.alloc(3)
    hdr[0] = 0x3e
    hdr.writeUInt16LE(frame.length, 1)
    sock.write(Buffer.concat([hdr, frame]))
  }
  const rx = (raw, snr = 6 + Math.random() * 4, rssi = -70 - Math.random() * 30) =>
    send(w().u8(Push.LogRxData).i8(snr * 4).i8(rssi).bytes(raw).get())

  // Each message is logged as heard (RX log) before it is queued, as the firmware does. Further copies of the same
  // packet, relayed along other paths, are heard a little later. A flooded packet's path lists the repeaters that
  // relayed it, nearest the sender first.
  const echoes = (packets) => packets.slice(1).forEach((p, i) => later(900 * (i + 1), () => rx(p, 2 + Math.random() * 6)))
  // A message heard now is logged and announced. One from the backlog (`heardAgo` seconds ago, while the app was away)
  // just waits in the queue.
  const queueDm = (from, text, txtType = 0, copies = [from.outPathLen === 0xff ? [0x7c] : [...from.outPath].reverse()], heardAgo = 0, ts = now() - heardAgo) => {
    const payload = Buffer.concat([Buffer.of(self.publicKey[0], from.publicKey[0]), crypto.randomBytes(2 + 32)])
    const size = hashSize(from)
    const packets = copies.map((hops) => w().u8((2 << 2) | 1).u8(pathLenOf(hops.length, size)).bytes(widePath(hops, size)).bytes(payload).get())
    if (!heardAgo) rx(packets[0])
    if (!heardAgo) echoes(packets)
    queue.push(w().u8(Resp.ContactMsgRecvV3).i8(7.5 * 4).u16(0).bytes(from.publicKey.subarray(0, 6))
      .u8(pathLenOf(copies[0].length, size)).u8(txtType).u32(ts).str(text).get())
    if (!heardAgo) send(Buffer.of(Push.MsgWaiting))
  }
  // The web pages room firmware: "GET /path" is answered with the page's chunks, one plain message each, every chunk
  // starting "~<chunk>/<total> <path>" and carrying the timestamp of the first chunk plus its index.
  // "GET /path <tag>" from a client that has the page: if the tag (SHA-256 of the text, first 4 bytes in hex) is still the
  // page's, one "~= <path> <tag>" message instead.
  const servePage = (room, text) => {
    const m = /^GET (\/\S{0,24})(?: ([0-9a-f]{8}))?$/.exec(text)
    if (!m) return false
    const path = m[1]
    const isForum = !!forum.parsePath(path)
    const role = roles.get(room.publicKey.toString('hex')) ?? 0
    const mayRead = roomAdmin.mayRead(role, isForum)
    const off = role !== 3 && !roomAdmin.on(isForum ? 'forum' : 'pages')
    const chunks = off ? (isForum ? FORUM_OFF_PAGE : PAGES_OFF_PAGE) : !mayRead ? MEMBERS_ONLY_PAGE : isForum ? forum.page(path) : servedPage(path) ?? ["# Not found\nThere's no page by that name here.\n=> / Home"]
    const base = now()
    if (m[2] && m[2] === crypto.createHash('sha256').update(chunks.join('\n')).digest('hex').slice(0, 8)) {
      later(1500, () => queueDm(room, `~= ${path} ${m[2]}`, 0, [[]], 0, base))
      return true
    }
    chunks.forEach((body, i) => later(1500 + i * 1800, () => queueDm(room, `~${i + 1}/${chunks.length} ${path}\n${body}`, 0, [[]], 0, base + i)))
    return true
  }
  // Chat the admin turned off: the room says so, once, as its own message.
  const chatOff = (room, text) => {
    if (roomAdmin.on('chat') || (roles.get(room.publicKey.toString('hex')) ?? 0) < 2 || /^(GET|POST|DEL) \//.test(text)) return
    later(1200, () => queueDm(room, 'Chat is off in this room.', 0, [[]]))
  }
  // "POST /b <title>\n<text>" or "POST /b/<id> <text>": a forum post, answered "~+ <path>" (the page it is on) or
  // "~! <path> <why>", as the firmware. "DEL /b/<id> <time>": a post deleted, answered "~- /b/<id>" ("~- /b" when its
  // topic went with it) or "~! <path> <why>". The room ACKs it first, as any message.
  const postToForum = (room, text) => {
    const del = /^DEL (\/\S{0,24}) ?(.*)$/.exec(text)
    const m = del ?? /^POST (\/\S{0,24}) ?([\s\S]*)$/.exec(text)
    if (!m) return false
    const key = room.publicKey.toString('hex')
    if (!logins.has(key)) return true // not logged in: the firmware doesn't know us
    const [, path, body] = m
    const at = forum.parsePath(path)
    const me = self.publicKey.subarray(0, 4).toString('hex')
    let reply
    if (!roomAdmin.on('forum') && !(del && roles.get(key) === 3)) reply = `~! ${path} the forum is off`
    else if (del) {
      if (!at || at.topic < 1 || at.page !== 1 || !/^[0-9a-f]{1,8}$/i.test(body)) reply = `~! ${path} use DEL /b/<id> <post time in hex>`
      else if ((roles.get(key) ?? 0) < 2) reply = `~! ${path} this login is read only: log in with the password to delete`
      else {
        const r = forum.removeBy(at.topic, parseInt(body, 16), me, roles.get(key) === 3)
        reply = r.why ? `~! ${path} ${r.why}` : `~- ${r.gone ? '/b' : path}`
      }
    } else if (!at || at.topic < 0) reply = `~! ${path} post to /b for a new topic, or to /b/<id> to reply`
    else if ((roles.get(key) ?? 0) < 2) reply = `~! ${path} this login is read only: log in with the password to post`
    else {
      const r = forum.post(at.topic, me, now(), body)
      reply = r.id ? `~+ ${forum.lastPagePath(r.id)}` : `~! ${path} ${r.why}`
    }
    later(1200, () => queueDm(room, reply, 0, [[]]))
    return true
  }
  // "POST /m <to> <text>": answered "~m+ <to> <time>" or "~m! <to> <why>", as the firmware. Someone the mock knows logs in
  // to the room 20 s later and gets it, which leaves you a receipt.
  const leaveMail = (room, text) => {
    if (!text.startsWith('POST /m ')) return false
    const key = room.publicKey.toString('hex')
    if (!logins.has(key)) return true // not logged in: the firmware doesn't know us
    const to = /^POST \/m ([0-9a-fA-F]{16}) /.exec(text)?.[1]?.toLowerCase() ?? '-'
    const reply = roomAdmin.on('mail')
      ? mailbox.leave(text, self.publicKey.toString('hex'), roles.get(key) ?? 0, now(), key)
      : `~m! ${to} mail is off in this room`
    later(1200, () => queueDm(room, reply, 0, [[]]))
    const taken = /^~m\+ ([0-9a-f]{16}) /.exec(reply)?.[1]
    if (taken && contacts.some((c) => c.publicKey.subarray(0, 8).toString('hex') === taken)) {
      later(20000, () => {
        for (let r = mailbox.next(taken); r; r = mailbox.next(taken)) mailbox.delivered(r, now())
      })
    }
    return true
  }
  // While you're logged in to the Web Room, it gives you what waits for you, one message at a time, as the firmware.
  const deliverMail = () => {
    const room = contacts.find((c) => c.name === 'Web Room')
    if (!room || !logins.has(room.publicKey.toString('hex'))) return
    mailbox.expire(now())
    const r = mailbox.next(self.publicKey.toString('hex'))
    if (!r) return
    queueDm(room, mailbox.message(r), 0, [[]], 0, r.time)
    mailbox.delivered(r, now())
  }
  const queueChannel = (idx, sender, text, copies = [[0x3a]], heardAgo = 0) => {
    const ts = now() - heardAgo
    const packets = copies.map((hops) => groupPacket(channels[idx].secret, ts, sender, text, hops))
    if (!heardAgo) rx(packets[0])
    if (!heardAgo) echoes(packets)
    queue.push(w().u8(Resp.ChannelMsgRecvV3).i8(6.25 * 4).u16(0).u8(idx).u8(copies[0].length).u8(0).u32(ts)
      .str(`${sender}: ${text}`).get())
    if (!heardAgo) send(Buffer.of(Push.MsgWaiting))
  }

  // Messages that came while the app was away: waiting in the queue when it starts a session, as on a real radio.
  const queueBacklog = () => {
    queueDm(contacts[0], 'Hey! Are you on the mesh today?', 0, [[0x3a]], 600)
    queueChannel(0, 'Bob', 'Morning all 👋 anyone hearing the ridge repeater?', [[0x7c]], 420)
    queueChannel(0, 'Alice', `@[${self.name}] can you hear me from town?`, [[0x3a]], 300)
  }

  // Background traffic once the app has started a session.
  const startTraffic = () => {
    every(4000, deliverMail)
    every(5000, () => {
      noise = Math.max(-120, Math.min(-100, noise + (Math.random() - 0.5) * 3))
      const live = contacts.filter((x) => !x.stale)
      const c = live[Math.floor(Math.random() * live.length)]
      const hops = advertHops(c)
      if (c.moving) Object.assign(c, walkerAt(Date.now()))
      rx(advertPacket(c, hops))
      c.advertPath = { pathLen: pathLenOf(hops.length, hashSize(c)), path: widePath(hops, hashSize(c)) }
      c.lastAdvert = now()
      send(w().u8(Push.Advert).bytes(c.publicKey).get())
      stats.recv++
    })
    // Other packets passing through: acks, requests, path replies, and direct packets on someone else's stored route.
    const peer = (dest, src, type, route, hops) =>
      w().u8((type << 2) | route).u8(hops.length).bytes(hops).bytes(Buffer.concat([Buffer.of(dest, src), crypto.randomBytes(18)])).get()
    const chatter = [
      () => w().u8((3 << 2) | 1).u8(2).bytes([0x7c, 0x3a]).bytes(crypto.randomBytes(4)).get(), // flooded ack
      () => peer(0x3a, 0xa1, 0, 1, [0x7c]), // Alice asks Ridge for status, via Harbour
      () => peer(0xb0, 0xe7, 8, 1, [0x7c, 0x9d]), // Weather Station returns a path to Bob
      () => peer(0xe7, 0xb0, 2, 2, [0x7c]), // Bob messages Weather Station on a stored route, Harbour next
      () => peer(0xb0, 0x52, 1, 2, []), // Town Room answers Bob, last hop
    ]
    every(3500, () => {
      rx(chatter[Math.floor(Math.random() * chatter.length)](), -2 + Math.random() * 12)
      stats.recv++
    })
    every(30000, () => {
      const lines = ['Testing from the hill, 3 hops out', 'Signal is great this morning', 'Anyone near the harbour?', 'Battery swap done ✅']
      queueChannel(Math.random() < 0.7 ? 0 : 1, Math.random() < 0.5 ? 'Bob' : 'Alice', lines[Math.floor(Math.random() * lines.length)])
    })
    // A new node advertises. As the firmware does: with manual add off every type is stored; with it on, only the types
    // ticked in the auto-add config. Either way the app is told with a NewAdvert push.
    later(12000, () => {
      if (byPrefix(discoverable.publicKey.subarray(0, 6))) return
      const hops = [0x7c]
      rx(advertPacket(discoverable, hops))
      const typeBit = { 1: 0x02, 2: 0x04, 3: 0x08, 4: 0x10 }[discoverable.type] ?? 0
      const wanted = (self.manualAddContacts & 1) === 0 || (self.autoAdd.config & typeBit) !== 0
      const near = self.autoAdd.maxHops === 0 || hops.length < self.autoAdd.maxHops
      if (wanted && near) contacts.push({ ...discoverable, lastAdvert: now(), lastMod: now() })
      send(contactFrame(Push.NewAdvert, { ...discoverable, lastAdvert: now() }))
    })
  }

  const remote = (frame, tag, delay = 700) => later(delay, () => send(frame))

  function handle(f) {
    const code = f[0]
    switch (code) {
      case Cmd.DeviceQuery:
        return send(w().u8(Resp.DeviceInfo).u8(14).u8(350 / 2).u8(MAX_CHANNELS).u32(self.blePin).cstr('13 Dec 2026', 12)
          .cstr('Mock LoRa Board', 40).cstr('v1.14.0-mock', 20).u8(self.clientRepeat).u8(self.pathHashMode).get())
      case Cmd.AppStart:
        send(w().u8(Resp.SelfInfo).u8(self.advType).i8(self.txPower).i8(self.maxTxPower).bytes(self.publicKey)
          .i32(self.lat * 1e6).i32(self.lon * 1e6).u8(self.multiAcks).u8(self.advertLocPolicy).u8(self.telemetry)
          .u8(self.manualAddContacts).u32(Math.round(self.freq * 1000)).u32(Math.round(self.bw * 1000)).u8(self.sf).u8(self.cr)
          .str(self.name).get())
        return
      case Cmd.GetDeviceTime:
        return send(w().u8(Resp.CurrTime).u32(now()).get())
      case Cmd.SetDeviceTime:
        return send(ok())
      case Cmd.GetContacts: {
        const since = f.length >= 5 ? f.readUInt32LE(1) : 0
        const list = contacts.filter((c) => c.lastMod > since)
        send(w().u8(Resp.ContactsStart).u32(list.length).get())
        for (const c of list) send(contactFrame(Resp.Contact, c))
        send(w().u8(Resp.EndOfContacts).u32(Math.max(0, ...contacts.map((c) => c.lastMod))).get())
        return
      }
      case Cmd.GetContactByKey: {
        const c = byPrefix(f.subarray(1, 33))
        return send(c ? contactFrame(Resp.Contact, c) : err(ERR_NOT_FOUND))
      }
      case Cmd.AddUpdateContact: {
        const key = f.subarray(1, 33)
        let c = byPrefix(key)
        if (!c) {
          c = { publicKey: Buffer.from(key) }
          contacts.push(c)
        }
        Object.assign(c, {
          type: f[33], flags: f[34], outPathLen: f[35], outPath: Buffer.from(f.subarray(36, 36 + (f[35] === 0xff ? 0 : f[35] & 63))),
          name: cstrAt(f, 100, 32), lastAdvert: f.readUInt32LE(132), lat: f.length >= 140 ? f.readInt32LE(136) / 1e6 : 0,
          lon: f.length >= 144 ? f.readInt32LE(140) / 1e6 : 0, lastMod: now(),
        })
        return send(ok())
      }
      case Cmd.RemoveContact: {
        const i = contacts.findIndex((c) => c.publicKey.equals(f.subarray(1, 33)))
        if (i < 0) return send(err(ERR_NOT_FOUND))
        contacts.splice(i, 1)
        return send(ok())
      }
      case Cmd.ResetPath: {
        const c = byPrefix(f.subarray(1, 33))
        if (!c) return send(err(ERR_NOT_FOUND))
        c.outPathLen = 0xff
        c.outPath = Buffer.alloc(0)
        c.lastMod = now()
        return send(ok())
      }
      case Cmd.ShareContact:
      case Cmd.ImportContact:
      case Cmd.SendSelfAdvert:
      case Cmd.SetDevicePin:
      case Cmd.SetFloodScopeKey:
      case Cmd.FactoryReset:
      case Cmd.SignData:
      case Cmd.ImportPrivateKey:
        if (code === Cmd.SetDevicePin) self.blePin = f.readUInt32LE(1)
        return send(ok())
      case Cmd.ExportContact:
        return send(w().u8(Resp.ExportContact).bytes(advertPacket((f.length > 1 && byPrefix(f.subarray(1, 33))) || { ...self, type: 1 }, [])).get())
      case Cmd.ExportPrivateKey:
        return send(w().u8(Resp.PrivateKey).bytes(self.privateKey).get())
      case Cmd.SetAdvertName:
        self.name = f.subarray(1).toString('utf8')
        return send(ok())
      case Cmd.SetAdvertLatLon:
        self.lat = f.readInt32LE(1) / 1e6
        self.lon = f.readInt32LE(5) / 1e6
        return send(ok())
      case Cmd.SetRadioTxPower:
        self.txPower = f.readInt8(1)
        return send(ok())
      case Cmd.SetRadioParams:
        self.freq = f.readUInt32LE(1) / 1000
        self.bw = f.readUInt32LE(5) / 1000
        self.sf = f[9]
        self.cr = f[10]
        if (f.length > 11) self.clientRepeat = f[11]
        return send(ok())
      case Cmd.SetOtherParams:
        self.manualAddContacts = f[1]
        self.telemetry = f[2]
        self.advertLocPolicy = f[3]
        self.multiAcks = f[4]
        return send(ok())
      case Cmd.SetTuningParams:
        self.tuning = { rxDelay: f.readUInt32LE(1) / 1000, af: f.readUInt32LE(5) / 1000 }
        return send(ok())
      case Cmd.GetTuningParams:
        return send(w().u8(Resp.TuningParams).u32(self.tuning.rxDelay * 1000).u32(self.tuning.af * 1000).get())
      case Cmd.GetAutoAddConfig:
        return send(w().u8(Resp.AutoAddConfig).u8(self.autoAdd.config).u8(self.autoAdd.maxHops).get())
      case Cmd.SetAutoAddConfig:
        self.autoAdd = { config: f[1], maxHops: f[2] }
        return send(ok())
      case Cmd.GetCustomVars:
        return send(w().u8(Resp.CustomVars).str(Object.entries(self.customVars).map(([k, v]) => `${k}:${v}`).join(',')).get())
      case Cmd.SetCustomVar: {
        const [k, v] = f.subarray(1).toString('utf8').split(':')
        if (!(k in self.customVars)) return send(err(ERR_ILLEGAL_ARG))
        self.customVars[k] = v
        return send(ok())
      }
      case Cmd.GetAllowedRepeatFreq:
        return send(w().u8(Resp.AllowedRepeatFreq).u32(433000).u32(433200).u32(869400).u32(869650).u32(918000).u32(918200).get())
      case Cmd.SetPathHashMode:
        self.pathHashMode = f[2]
        return send(ok())
      case Cmd.GetDefaultFloodScope:
        return send(self.floodScope ? w().u8(Resp.DefaultFloodScope).cstr(self.floodScope.name, 31).bytes(self.floodScope.key).get() : Buffer.of(Resp.DefaultFloodScope))
      case Cmd.SetDefaultFloodScope:
        self.floodScope = f.length >= 48 ? { name: cstrAt(f, 1, 31), key: Buffer.from(f.subarray(32, 48)) } : null
        return send(ok())
      case Cmd.GetBattAndStorage:
        return send(w().u8(Resp.BattAndStorage).u16(3950 + Math.floor(Math.random() * 20)).u32(412).u32(1984).get())
      case Cmd.GetStats: {
        const t = f[1]
        if (t === 0) return send(w().u8(Resp.Stats).u8(0).u16(3961).u32(Math.floor((Date.now() - stats.start) / 1000) + 7200).u16(0).u8(0).get())
        if (t === 1) return send(w().u8(Resp.Stats).u8(1).i16(Math.round(noise)).i8(-88).i8(8.5 * 4).u32(412).u32(1630).get())
        return send(w().u8(Resp.Stats).u8(2).u32(stats.recv).u32(stats.sent).u32(stats.sentFlood).u32(stats.sentDirect)
          .u32(stats.recvFlood).u32(stats.recvDirect).u32(4).get())
      }
      case Cmd.GetChannel: {
        const idx = f[1]
        if (idx >= MAX_CHANNELS) return send(err(ERR_NOT_FOUND))
        return send(w().u8(Resp.ChannelInfo).u8(idx).cstr(channels[idx].name, 32).bytes(channels[idx].secret).get())
      }
      case Cmd.SetChannel: {
        const idx = f[1]
        if (idx >= MAX_CHANNELS) return send(err(ERR_NOT_FOUND))
        channels[idx] = { name: cstrAt(f, 2, 32), secret: Buffer.from(f.subarray(34, 50)) }
        return send(ok())
      }
      case Cmd.SyncNextMessage:
        return send(queue.shift() ?? Buffer.of(Resp.NoMoreMessages))
      case Cmd.SendTxtMsg: {
        const txtType = f[1]
        const attempt = f[2]
        const c = byPrefix(f.subarray(7, 13))
        if (!c) return send(err(ERR_NOT_FOUND))
        const text = f.subarray(13).toString('utf8')
        const tag = newTag()
        const flood = c.outPathLen === 0xff
        send(sent(tag, flood))
        stats.sent++
        // Bob is far away: his first attempt is lost, the retry gets through.
        if (c.name === 'Bob' && attempt === 0) return
        later(600 + Math.random() * 900, () => send(w().u8(Push.SendConfirmed).u32(tag).u32(800 + Math.floor(Math.random() * 1200)).get()))
        if (txtType === 1 && c.type !== 1) {
          // As the firmware: a command no newer than the last one is a retry of it (or a replay), and isn't run again.
          const ts = f.readUInt32LE(3)
          const fresh = ts > (c.cliStamp ?? 0)
          c.cliStamp = Math.max(ts, c.cliStamp ?? 0)
          const reply = fresh ? cliReply(text, c) : ''
          if (reply) later(1500, () => queueDm(c, reply, 1))
        } else if (c.type === 1) later(2500, () => queueDm(c, `Got it: "${text.slice(0, 80)}"`))
        else if (c.name === 'Web Room' && txtType === 0 && attempt === 0 && !leaveMail(c, text) && !postToForum(c, text) && !servePage(c, text)) chatOff(c, text)
        return
      }
      case Cmd.SendChannelTxtMsg: {
        const idx = f[2]
        const ts = f.readUInt32LE(3)
        const text = f.subarray(7).toString('utf8')
        if (idx >= MAX_CHANNELS || !channels[idx].name) return send(err(ERR_NOT_FOUND))
        send(ok())
        stats.sent++
        // Two repeaters rebroadcast it, which the app counts as "heard N repeats".
        later(500, () => rx(groupPacket(channels[idx].secret, ts, self.name, text, [0x3a])))
        later(1300, () => rx(groupPacket(channels[idx].secret, ts, self.name, text, [0x3a, 0x7c])))
        return
      }
      case Cmd.SendChannelData:
        return send(ok())
      case Cmd.SendLogin: {
        const c = byPrefix(f.subarray(1, 33))
        if (!c) return send(err(ERR_NOT_FOUND))
        const pw = f.subarray(33).toString('utf8')
        send(sent(newTag(), false, 4000))
        // The Web Room as the firmware: its own passwords, guests only when it lets them in, and its list of users.
        const role = c.name === 'Web Room' ? roomAdmin.login(self.publicKey, pw) : pw === 'admin' ? 3 : pw === '' ? 0 : c.type === 3 && pw === 'hello' ? 2 : null
        const okLogin = role !== null
        const admin = role === 3
        if (okLogin) logins.set(c.publicKey.toString('hex'), admin)
        if (okLogin) roles.set(c.publicKey.toString('hex'), role)
        return remote(w().u8(okLogin ? Push.LoginSuccess : Push.LoginFail).u8(admin ? 1 : 0).bytes(c.publicKey.subarray(0, 6))
          .u32(now()).u8(role ?? 0).u8(1).get())
      }
      case Cmd.Logout:
        logins.delete(f.subarray(1, 33).toString('hex'))
        return send(ok())
      case Cmd.HasConnection:
        return send(logins.has(f.subarray(1, 33).toString('hex')) ? ok() : err(ERR_NOT_FOUND))
      case Cmd.SendStatusReq: {
        const c = byPrefix(f.subarray(1, 33))
        if (!c) return send(err(ERR_NOT_FOUND))
        send(sent(newTag(), false))
        return remote(w().u8(Push.StatusResponse).u8(0).bytes(c.publicKey.subarray(0, 6)).bytes(statusData()).get())
      }
      case Cmd.SendTelemetryReq: {
        if (f.length < 36) return remote(w().u8(Push.TelemetryResponse).u8(0).bytes(self.publicKey.subarray(0, 6)).bytes(telemetry(null)).get(), 0, 100)
        const c = byPrefix(f.subarray(4, 36))
        if (!c) return send(err(ERR_NOT_FOUND))
        send(sent(newTag(), false))
        return remote(w().u8(Push.TelemetryResponse).u8(0).bytes(c.publicKey.subarray(0, 6)).bytes(telemetry(c)).get())
      }
      case Cmd.SendBinaryReq: {
        const c = byPrefix(f.subarray(1, 33))
        if (!c) return send(err(ERR_NOT_FOUND))
        const req = f.subarray(33)
        const tag = newTag()
        send(sent(tag, false))
        let data = Buffer.alloc(0)
        if (req[0] === 0x57) {
          // Only the web room firmware answers what it has on; other rooms let the request time out.
          if (c.name !== 'Web Room') return
          data = roomAdmin.features()
        } else if (req[0] === 0x06) {
          const prefixLen = req[6] || 6
          const ns = contacts.filter((x) => x !== c && x.type === 2).concat(contacts.filter((x) => x.type === 1).slice(0, 2))
          const nw = w().u16(ns.length).u16(ns.length)
          ns.forEach((n, i) => nw.bytes(n.publicKey.subarray(0, prefixLen)).u32(30 + i * 140).i8((9 - i * 3.5) * 4))
          data = nw.get()
        } else if (req[0] === 0x05) {
          data = w().bytes(self.publicKey.subarray(0, 6)).u8(3).bytes(contacts[0].publicKey.subarray(0, 6)).u8(2)
            .bytes(contacts[1].publicKey.subarray(0, 6)).u8(1).get()
        }
        return remote(w().u8(Push.BinaryResponse).u8(0).u32(tag).bytes(data).get())
      }
      case Cmd.SendPathDiscoveryReq: {
        const c = byPrefix(f.subarray(2, 34))
        if (!c) return send(err(ERR_NOT_FOUND))
        send(sent(newTag(), true, 5000))
        const out = c.type === 2 && c.publicKey[0] === 0x3a ? [] : [0x3a]
        return later(1200, () => {
          c.outPathLen = out.length
          c.outPath = Buffer.from(out)
          c.lastMod = now()
          send(w().u8(Push.PathDiscoveryResponse).u8(0).bytes(c.publicKey.subarray(0, 6)).u8(out.length).bytes(out)
            .u8(out.length).bytes([...out].reverse()).get())
          send(w().u8(Push.PathUpdated).bytes(c.publicKey).get())
        })
      }
      case Cmd.SendTracePath: {
        const tag = f.readUInt32LE(1)
        const auth = f.readUInt32LE(5)
        const flags = f[9]
        const path = f.subarray(10)
        const hops = path.length >> (flags & 3)
        if (!hops) return send(err(ERR_ILLEGAL_ARG))
        send(sent(tag, false, 2500))
        const snrs = Array.from({ length: hops }, (_, i) => (10 - i * 2.75 - Math.random()) * 4)
        return remote(w().u8(Push.TraceData).u8(0).u8(path.length).u8(flags).u32(tag).u32(auth).bytes(path)
          .bytes(Buffer.from(Int8Array.from(snrs.map(Math.round)).buffer)).i8(8.25 * 4).get(), tag, 900)
      }
      case Cmd.GetAdvertPath: {
        const c = byPrefix(f.subarray(2, 34))
        if (!c?.advertPath) return send(err(ERR_NOT_FOUND))
        return send(w().u8(Resp.AdvertPath).u32(c.lastAdvert).u8(c.advertPath.pathLen).bytes(c.advertPath.path).get())
      }
      case Cmd.SignStart:
        return send(w().u8(Resp.SignStart).u8(0).u32(8192).get())
      case Cmd.SignFinish:
        return send(w().u8(Resp.Signature).bytes(crypto.randomBytes(64)).get())
      case Cmd.RunCliCommand:
        return send(w().u8(Resp.CliReply).str(cliReply(f.subarray(1).toString('utf8'))).get())
      case Cmd.Reboot:
        console.log('reboot requested: dropping connection')
        return sock.destroy()
      default:
        console.log(`unsupported command ${code}`)
        return send(err(ERR_UNSUPPORTED))
    }
  }

  let started = false
  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 3) {
      if (buf[0] !== 0x3c) {
        buf = buf.subarray(1)
        continue
      }
      const len = buf.readUInt16LE(1)
      if (buf.length < 3 + len) break
      const frame = buf.subarray(3, 3 + len)
      buf = buf.subarray(3 + len)
      try {
        handle(frame)
      } catch (e) {
        console.error('handler error', e)
        send(err(ERR_ILLEGAL_ARG))
      }
      if (!started && frame[0] === Cmd.AppStart) {
        started = true
        queueBacklog()
        later(1500, startTraffic)
      }
    }
  })
  const stop = () => {
    alive = false
    timers.forEach((t) => (clearTimeout(t), clearInterval(t)))
  }
  sock.on('close', () => {
    stop()
    console.log('client disconnected')
  })
  sock.on('error', stop)
})

server.listen(PORT, '127.0.0.1', () => console.log(`mock MeshCore radio listening on 127.0.0.1:${PORT}`))
