import { createElement } from 'react'
import { Siren } from 'lucide-react'
import { toast } from 'sonner'
import { MeshCoreClient, MeshCoreError, nowSecs } from './meshcore/client'
import { bytesEqual, fromHex, toHex, utf8 } from './meshcore/bytes'
import { AdvType, MAX_TEXT_LEN, OUT_PATH_UNKNOWN, PayloadType, Push, RouteType, TxtType } from './meshcore/constants'
import { channelHash, decryptGroupPayload, parseGroupText, splitSender } from './meshcore/crypto'
import { decodePacket, type DecodedPacket } from './meshcore/packet'
import { pathHashCount, pathHashSize } from './meshcore/path'
import type { Frame } from './meshcore/codec'
import type { ChannelInfo, Contact, ContactMessage, ChannelMessage } from './meshcore/types'
import type { Transport } from './meshcore/transports/transport'
import { SerialTransport } from './meshcore/transports/serial'
import { BleTransport } from './meshcore/transports/ble'
import { TcpTransport } from './meshcore/transports/tcp'
import { addMessage, db, fnv1a, touchConversation, type CachedContact, type HeardPath, type ReplyRef, type StoredMessage } from './db'
import { useMesh, type RxLogItem } from '@/store/mesh'
import { useSettings, type LastConnection } from '@/store/settings'
import { useUi } from '@/store/ui'
import { displayName, senderName as shownSender, UNKNOWN_SENDER } from '@/store/notes'
import { isBlockedKey, isBlockedSender } from '@/store/blocks'
import { notePathHash } from '@/store/pathHash'
import { useAutoReplies } from '@/store/autoReplies'
import { pickRule, renderReply, ReplyLimiter, type Incoming } from './autoReply'
import { parseMailAnswer, parseMailDelivery, parseMailReceipt, parseMailRequest } from './mail'
import { deletedPath, parseChunk, parsePostReply, parseUnchanged, postedPath, requestedPath } from './webpage'

// ---------------------------------------------------------------------------
// Conversation keys
// ---------------------------------------------------------------------------

export const contactConv = (keyHex: string) => `c:${keyHex}`
export const channelConv = (secret: Uint8Array) => `ch:${toHex(secret)}`
export const cliConv = (keyHex: string) => `cli:${keyHex}`

export function parseConv(convKey: string): { kind: 'contact' | 'channel' | 'cli'; id: string } {
  const [kind, id] = convKey.split(':') as [string, string]
  return { kind: kind === 'ch' ? 'channel' : kind === 'cli' ? 'cli' : 'contact', id }
}

export function isEmptyChannel(ch: ChannelInfo): boolean {
  return !ch.name && ch.secret.every((b) => b === 0)
}

// ---------------------------------------------------------------------------
// Module state (lives outside React)
// ---------------------------------------------------------------------------

let userDisconnect = false
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectDelay = 2000
let batteryTimer: ReturnType<typeof setInterval> | null = null
let rxSeq = 0
const ackWaiters = new Map<number, (rtt: number) => void>()
const earlyAcks = new Map<number, number>()
/**
 * Set while the radio hands over the messages it kept while the app was away, as it does first thing on connecting.
 * Auto replies leave those alone: they may be hours old.
 */
let backlog = false
const replyLimiter = new ReplyLimiter()
/** Our recent channel posts, for counting repeats heard in the RX log. */
const recentOutgoing = new Map<string, { id: number; expires: number }>()

/**
 * Message packets heard in the RX log, grouped by payload: every copy of one message has the same payload and its own
 * path. The radio logs a packet before it hands over the message, so the message can take the paths heard so far,
 * and copies heard later are added to it.
 */
interface HeardPacket {
  at: number
  type: number
  srcHash?: number
  destHash?: number
  /** Channel messages: `<conv>|<timestamp>|<text>|<sender>`, as decrypted. */
  match?: string
  copies: HeardPath[]
  messageId?: number
}
const heardPackets = new Map<string, HeardPacket>()
const HEARD_TTL_MS = 120_000
const MAX_COPIES = 8

function rememberCopy(packet: DecodedPacket, snr: number): HeardPacket {
  const now = Date.now()
  for (const [k, h] of heardPackets) if (now - h.at > HEARD_TTL_MS) heardPackets.delete(k)
  const key = `${packet.payloadType}|${toHex(packet.payload)}`
  let heard = heardPackets.get(key)
  if (!heard) {
    heard = { at: now, type: packet.payloadType, srcHash: packet.srcHash, destHash: packet.destHash, copies: [] }
    heardPackets.set(key, heard)
  }
  if (heard.copies.length < MAX_COPIES) {
    heard.copies.push({ hops: packet.hops.map(toHex).join(','), snr, at: now })
    if (heard.messageId !== undefined) void db.messages.update(heard.messageId, { paths: [...heard.copies] })
  }
  return heard
}

/** The heard copies of a direct message from this sender, if its packet was logged in the last minute. */
function claimDirectPacket(senderPrefix: Uint8Array, pathLen: number): HeardPacket | undefined {
  const self = state().selfInfo
  if (!self) return undefined
  const fresh = [...heardPackets.values()].filter(
    (h) =>
      h.type === PayloadType.TxtMsg &&
      h.messageId === undefined &&
      h.srcHash === senderPrefix[0] &&
      h.destHash === self.publicKey[0] &&
      Date.now() - h.at < 60_000,
  )
  // the radio delivers the first copy it heard, so its hop count must match
  const hops = pathHashCount(pathLen)
  return fresh.reverse().find((h) => h.copies[0] && (h.copies[0].hops ? h.copies[0].hops.split(',').length : 0) === hops)
}
let channelByHash = new Map<number, ChannelInfo[]>()

const state = () => useMesh.getState()
const setState = (p: Parameters<ReturnType<typeof useMesh.getState>['set']>[0]) => state().set(p)

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

export type ConnectRequest =
  | { kind: 'serial'; port?: SerialPort }
  | { kind: 'ble'; device?: BluetoothDevice }
  | { kind: 'tcp'; host: string; port: number }

async function makeTransport(req: ConnectRequest): Promise<Transport> {
  if (req.kind === 'serial') return req.port ? new SerialTransport(req.port) : SerialTransport.request()
  if (req.kind === 'ble') return req.device ? new BleTransport(req.device) : BleTransport.request()
  return new TcpTransport(req.host, req.port)
}

let lastRequest: ConnectRequest | null = null
/**
 * Bumped by every connection attempt. An attempt that finds it has been overtaken (auto-connect at launch racing a
 * click on Connect, say) closes its own link, so only one client ever feeds the app.
 */
let attempt = 0

export async function connect(req: ConnectRequest): Promise<void> {
  cancelReconnect()
  if (state().client) await disconnect()
  const mine = ++attempt
  userDisconnect = false
  setState({ status: 'connecting', error: null })
  let t: Transport
  try {
    t = await makeTransport(req)
  } catch (e) {
    if (mine !== attempt) return
    setState({ status: 'disconnected' })
    // The user closing the picker is not an error.
    if (e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'AbortError')) return
    throw e
  }
  if (mine !== attempt) {
    await t.close().catch(() => {})
    return
  }
  // Remember the concrete device so reconnects skip the picker.
  if (t instanceof SerialTransport) lastRequest = { kind: 'serial', port: t.port }
  else if (t instanceof BleTransport) lastRequest = { kind: 'ble', device: t.device }
  else lastRequest = req
  await startSession(t, mine)
}

async function startSession(t: Transport, mine: number) {
  const client = new MeshCoreClient(t)
  backlog = true
  client.on((e) => {
    if (mine !== attempt) return
    switch (e.type) {
      case 'contactMessage':
        void onContactMessage(e.msg)
        break
      case 'channelMessage':
        void onChannelMessage(e.msg)
        break
      case 'push':
        void onPush(e.frame)
        break
      case 'disconnected':
        onDisconnected(e.reason)
        break
    }
  })

  try {
    await client.connect()
  } catch (e) {
    await t.close().catch(() => {})
    if (mine !== attempt) return
    setState({ status: 'disconnected', client: null })
    throw e
  }
  if (mine !== attempt) {
    await client.disconnect().catch(() => {})
    return
  }

  const selfInfo = client.selfInfo!
  const deviceKey = toHex(selfInfo.publicKey)
  setState({
    client,
    status: 'syncing',
    transportKind: t.kind,
    transportLabel: t.label,
    deviceKey,
    selfInfo,
    deviceInfo: client.deviceInfo,
    contactsFull: false,
  })

  const last: LastConnection =
    t instanceof TcpTransport
      ? { kind: 'tcp', host: t.host, port: t.port, label: t.label }
      : { kind: t.kind, label: t.label }
  useSettings.getState().set({ lastConnection: last })
  reconnectDelay = 2000

  try {
    await client.syncDeviceTime()
    await refreshContacts()
    await refreshChannels()
    await refreshBattery()
  } catch (e) {
    console.warn('Initial sync incomplete', e)
    toast.error('Connected, but the initial sync did not finish', { description: errorText(e) })
  }
  setState({ status: 'connected' })
  void client.drainMessages().finally(() => {
    if (mine === attempt) backlog = false
  })

  if (batteryTimer) clearInterval(batteryTimer)
  batteryTimer = setInterval(() => void refreshBattery().catch(() => {}), 60_000)
}

export async function disconnect() {
  userDisconnect = true
  cancelReconnect()
  const client = state().client
  if (batteryTimer) clearInterval(batteryTimer)
  batteryTimer = null
  setState({ client: null, status: 'disconnected', logins: {} })
  if (client) await client.disconnect().catch(() => {})
}

function onDisconnected(reason?: string) {
  if (batteryTimer) clearInterval(batteryTimer)
  batteryTimer = null
  setState({ client: null, logins: {} })
  for (const [, resolve] of ackWaiters) resolve(-1)
  ackWaiters.clear()
  if (userDisconnect) {
    setState({ status: 'disconnected' })
    return
  }
  toast.warning('Radio disconnected', { description: reason })
  if (useSettings.getState().autoReconnect && lastRequest) scheduleReconnect()
  else setState({ status: 'disconnected', error: reason ?? null })
}

function scheduleReconnect() {
  setState({ status: 'reconnecting' })
  cancelReconnect()
  reconnectTimer = setTimeout(async () => {
    if (userDisconnect || !lastRequest) return
    const mine = ++attempt
    try {
      const t = await makeTransport(lastRequest)
      if (mine !== attempt) return void (await t.close().catch(() => {}))
      await startSession(t, mine)
      if (mine !== attempt) return
      toast.success('Reconnected')
    } catch {
      reconnectDelay = Math.min(reconnectDelay * 2, 30_000)
      if (!userDisconnect) scheduleReconnect()
    }
  }, reconnectDelay)
}

export function cancelReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = null
  if (state().status === 'reconnecting') setState({ status: 'disconnected' })
}

/** On launch: reconnect to the last TCP host, or the only previously granted USB port. */
export async function autoConnect() {
  const last = useSettings.getState().lastConnection
  if (!last) return
  try {
    if (last.kind === 'tcp' && last.host && last.port) await connect({ kind: 'tcp', host: last.host, port: last.port })
    else if (last.kind === 'serial') {
      const ports = await SerialTransport.known()
      if (ports.length === 1) await connect({ kind: 'serial', port: ports[0] })
    }
  } catch (e) {
    console.info('Auto-connect skipped', e)
    setState({ status: 'disconnected' })
  }
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

export async function refreshContacts() {
  const client = requireClient()
  const { contacts } = await client.getContacts()
  const map: Record<string, Contact> = {}
  for (const c of contacts) map[toHex(c.publicKey)] = c
  setState({ contacts: map })
  const deviceKey = state().deviceKey!
  const lastHeard = state().lastHeard
  await db.transaction('rw', db.contacts, async () => {
    await db.contacts.where('deviceKey').equals(deviceKey).delete()
    await db.contacts.bulkPut(contacts.map((c) => toCached(deviceKey, c, lastHeard[toHex(c.publicKey)])))
  })
}

export async function refreshContact(publicKey: Uint8Array) {
  const client = requireClient()
  const key = toHex(publicKey)
  try {
    const c = await client.getContactByKey(publicKey)
    setState({ contacts: { ...state().contacts, [key]: c } })
    await db.contacts.put(toCached(state().deviceKey!, c, state().lastHeard[key]))
  } catch (e) {
    if (e instanceof MeshCoreError && e.code === 2) removeContactLocal(key)
    else throw e
  }
}

/**
 * Removes contacts from the radio one at a time, so each is gone from the list as soon as the radio confirms it.
 * `stop` is checked between removals. Ends with a full refresh so the list matches the radio.
 */
export async function removeContacts(
  keys: string[],
  onProgress: (done: number) => void,
  stop: () => boolean,
): Promise<{ removed: number; failed: number; stopped: boolean }> {
  const client = requireClient()
  let removed = 0
  let failed = 0
  for (const key of keys) {
    if (stop()) break
    const c = state().contacts[key]
    try {
      if (c) await client.removeContact(c.publicKey)
      removeContactLocal(key)
      removed++
    } catch (e) {
      // Already gone from the radio counts as removed.
      if (e instanceof MeshCoreError && e.code === 2) {
        removeContactLocal(key)
        removed++
      } else failed++
    }
    onProgress(removed + failed)
  }
  await refreshContacts().catch(() => {})
  return { removed, failed, stopped: removed + failed < keys.length }
}

function removeContactLocal(key: string) {
  const { [key]: gone, ...rest } = state().contacts
  // Every advert from a node that isn't a contact asks the radio for it and lands here: leave the list as it was.
  if (!gone) return
  setState({ contacts: rest })
  void db.contacts.delete([state().deviceKey!, key])
}

/** Load the contact list saved from the last session, so history is browsable offline. */
export async function loadCachedContacts(deviceKey: string) {
  const rows = await db.contacts.where('deviceKey').equals(deviceKey).toArray()
  const map: Record<string, Contact> = {}
  const lastHeard: Record<string, number> = {}
  for (const r of rows) {
    map[r.key] = fromCached(r)
    if (r.lastHeardAt) lastHeard[r.key] = r.lastHeardAt
  }
  setState({ contacts: map, lastHeard })
}

export async function refreshChannels() {
  const client = requireClient()
  const channels = await client.getChannels()
  setState({ channels })
  channelByHash = new Map()
  for (const ch of channels) {
    if (isEmptyChannel(ch)) continue
    const h = channelHash(ch.secret)
    channelByHash.set(h, [...(channelByHash.get(h) ?? []), ch])
    await touchConversation(state().deviceKey!, channelConv(ch.secret), (prev) => ({
      title: ch.name,
      lastMessageAt: prev.lastMessageAt || 0,
    }))
  }
}

export async function refreshBattery() {
  const client = state().client
  if (!client) return
  setState({ battery: await client.getBattAndStorage() })
}

export async function refreshSelf() {
  const client = requireClient()
  const selfInfo = await client.refreshSelfInfo()
  setState({ selfInfo })
}

// ---------------------------------------------------------------------------
// Incoming
// ---------------------------------------------------------------------------

function findContactByPrefix(prefix: Uint8Array): Contact | undefined {
  const n = prefix.length
  return Object.values(state().contacts).find((c) => bytesEqual(c.publicKey, prefix, n))
}

async function onContactMessage(msg: ContactMessage) {
  const deviceKey = state().deviceKey
  if (!deviceKey) return
  const contact = findContactByPrefix(msg.pubKeyPrefix)
  const key = contact ? toHex(contact.publicKey) : toHex(msg.pubKeyPrefix)
  // Blocked: not saved, no notification. The radio has already received it, and acknowledged it if it was a direct message.
  if (isBlockedKey(key)) return
  const isCli = msg.txtType === TxtType.CliData
  const convKey = isCli ? cliConv(key) : contactConv(key)

  let senderName = contact?.name ?? `Unknown ${key.slice(0, 8)}`
  let senderKey = key
  let direction: 'in' | 'out' = 'in'
  if (msg.authorPrefix) {
    senderKey = toHex(msg.authorPrefix)
    const self = state().selfInfo
    if (self && bytesEqual(self.publicKey, msg.authorPrefix, 4)) {
      direction = 'out'
      senderName = self.name
    } else {
      if (isBlockedKey(senderKey)) return
      senderName = findContactByPrefix(msg.authorPrefix)?.name ?? senderKey
    }
  }

  // A message that came along a stored route arrives with an empty path, so only flooded ones carry their route, and the
  // path hash size the sender floods with.
  const heard = msg.pathLen === OUT_PATH_UNKNOWN ? undefined : claimDirectPacket(msg.pubKeyPrefix, msg.pathLen)
  if (contact && msg.pathLen !== OUT_PATH_UNKNOWN) notePathHash(key, pathHashSize(msg.pathLen), 'message')
  const stored: StoredMessage = {
    deviceKey,
    convKey,
    direction,
    text: msg.text,
    senderName,
    senderKey,
    senderTimestamp: msg.senderTimestamp,
    receivedAt: Date.now(),
    snr: msg.snr,
    pathLen: msg.pathLen,
    txtType: msg.txtType,
    status: direction === 'out' ? 'delivered' : undefined,
    paths: heard ? [...heard.copies] : undefined,
    dedupe: `${deviceKey}|${convKey}|${msg.senderTimestamp}|${senderKey}|${fnv1a(msg.text)}`,
  }
  const id = await addMessage(stored)
  if (id === null) return
  if (heard) heard.messageId = id
  if (isCli) {
    if (direction === 'in') cliWaiters.get(key)?.(msg.text)
    return
  }
  const isRoom = contact?.type === AdvType.Room
  // A chunk of a page the room sent because we asked for it: shown in the room's page view, with no alert.
  const chunk = isRoom && direction === 'in' ? parseChunk(msg.text) : null
  if (chunk) {
    await bumpConversation(convKey, contact!.name, `Page ${chunk.path} · ${chunk.index} of ${chunk.total}`, false, false)
    return
  }
  // The room's answer that the page we have is still its page.
  const same = isRoom && direction === 'in' ? parseUnchanged(msg.text) : null
  if (same) {
    await bumpConversation(convKey, contact!.name, `Page ${same.path} · unchanged`, false, false)
    return
  }
  // Mail the room kept for us, sent as a plain message of its own (chat from anyone else comes with its author's key):
  // an alert, like a direct message. Its answers and receipts show in the mail view, with no alert.
  const fromRoom = isRoom && direction === 'in' && !msg.authorPrefix
  const mail = fromRoom ? parseMailDelivery(msg.text) : null
  if (mail) {
    const from = findContactByPrefix(fromHex(mail.from))
    const name = from ? displayName(toHex(from.publicKey), from.name) : mail.from.slice(0, 8)
    await bumpConversation(convKey, contact!.name, `Mail from ${name}: ${mail.text}`, true, false)
    notify(`${name}, via ${displayName(key, contact!.name)}`, mail.text, convKey, 'direct')
    return
  }
  const answer = fromRoom ? parseMailAnswer(msg.text) : null
  const receipt = fromRoom && !answer ? parseMailReceipt(msg.text) : null
  if (answer || receipt) {
    const toKey = answer ? answer.to : receipt!.to
    const to = toKey ? findContactByPrefix(fromHex(toKey)) : undefined
    const toName = to ? displayName(toHex(to.publicKey), to.name) : (toKey?.slice(0, 8) ?? 'them')
    let preview: string
    if (receipt) preview = `Mail · delivered to ${toName}`
    else if (answer!.kind === 'taken') preview = `Mail · waiting for ${toName}`
    else preview = `Mail · not left: ${answer!.why === 'NO_MAILBOX' ? 'this room has no mailbox' : answer!.why}`
    await bumpConversation(convKey, contact!.name, preview, false, false)
    return
  }
  // The room's answer to a forum post or deletion: shown in the forum, with no alert.
  const posted = isRoom && direction === 'in' ? parsePostReply(msg.text) : null
  if (posted) {
    const preview =
      posted.kind === 'posted' ? `Forum · posted on ${posted.path}` : posted.kind === 'deleted' ? 'Forum · post deleted' : `Forum · not done: ${posted.why}`
    await bumpConversation(convKey, contact!.name, preview, false, false)
    return
  }
  await bumpConversation(convKey, contact?.name ?? senderName, isRoom ? `${senderName}: ${msg.text}` : msg.text, direction === 'in', false)
  if (direction === 'in') {
    notify(
      contact ? displayName(key, contact.name) : senderName,
      isRoom ? `${shownSender(senderName)}: ${msg.text}` : msg.text,
      convKey,
      'direct',
    )
  }
}

async function onChannelMessage(msg: ChannelMessage) {
  const live = !backlog
  const deviceKey = state().deviceKey
  if (!deviceKey) return
  const ch = state().channels.find((c) => c.index === msg.channelIdx)
  if (!ch) return
  const convKey = channelConv(ch.secret)
  const { sender, text } = splitSender(msg.text)
  const name = sender || UNKNOWN_SENDER
  // Channel messages carry only the sender's name, so that is what a block matches. Blocking "Unknown" blocks nameless senders.
  if (isBlockedSender(name)) return
  const selfName = state().selfInfo?.name ?? ''
  const mentionsMe = !!selfName && text.includes(`@[${selfName}]`)
  const match = `${convKey}|${msg.senderTimestamp}|${text}|${sender}`
  const heard = [...heardPackets.values()].find((h) => h.match === match && h.messageId === undefined)
  const stored: StoredMessage = {
    deviceKey,
    convKey,
    direction: 'in',
    text,
    senderName: name,
    senderTimestamp: msg.senderTimestamp,
    receivedAt: Date.now(),
    snr: msg.snr,
    pathLen: msg.pathLen,
    txtType: msg.txtType,
    mentionsMe,
    paths: heard ? [...heard.copies] : undefined,
    dedupe: `${deviceKey}|${convKey}|${msg.senderTimestamp}|${sender}|${fnv1a(text)}`,
  }
  const id = await addMessage(stored)
  if (id === null) return
  if (heard) heard.messageId = id
  await bumpConversation(convKey, ch.name, `${name}: ${text}`, true, mentionsMe)
  const conv = await db.conversations.get([deviceKey, convKey])
  if (conv?.emergency) alertEmergency(ch.name, `${shownSender(name)}: ${text}`, convKey)
  else notify(ch.name, `${shownSender(name)}: ${text}`, convKey, mentionsMe ? 'mention' : 'channel')
  if (live && sender) {
    const first = heard?.copies[0]
    autoReply(convKey, id, {
      sender,
      text,
      hops: msg.pathLen === OUT_PATH_UNKNOWN ? 0 : pathHashCount(msg.pathLen),
      path: first ? (first.hops ? first.hops.split(',') : []) : null,
      snr: msg.snr,
      at: stored.receivedAt,
      channel: ch.name,
    })
  }
}

/** Answers a channel message when one of the channel's rules matches it, after the rule's wait. */
function autoReply(convKey: string, messageId: number, msg: Incoming) {
  const selfName = state().selfInfo?.name ?? ''
  if (!selfName || msg.sender === selfName) return
  const rules = useAutoReplies.getState().rules.filter((r) => r.conv === convKey)
  const rule = pickRule(rules, msg, selfName)
  if (!rule || !replyLimiter.take(rule, msg.sender, Date.now())) return
  setTimeout(() => {
    // As the rule is now: turned off or changed while waiting.
    const now = useAutoReplies.getState().rules.find((r) => r.id === rule.id)
    if (!now?.enabled || state().status !== 'connected') return
    const text = renderReply(now.response, msg, useSettings.getState().use24h, maxTextBytes(convKey))
    if (!text) return
    const replyTo = { id: messageId, sender: msg.sender, text: msg.text }
    sendChannel(parseConv(convKey).id, text, replyTo, true).catch((e) => console.warn('Auto reply not sent', e))
  }, rule.delay * 1000)
}

async function bumpConversation(convKey: string, title: string, preview: string, incoming: boolean, mention: boolean) {
  const deviceKey = state().deviceKey!
  const viewing = useUi.getState().activeConv === convKey && useUi.getState().view === 'chats' && document.hasFocus()
  await touchConversation(deviceKey, convKey, (prev) => ({
    title,
    lastMessageAt: Date.now(),
    lastPreview: preview.replace(/@\[([^\]]+)\]/g, "@$1").slice(0, 120),
    unread: incoming && !viewing ? prev.unread + 1 : prev.unread,
    mentions: mention && !viewing ? prev.mentions + 1 : prev.mentions,
    lastReadAt: viewing ? Date.now() : prev.lastReadAt,
  }))
  void updateBadge()
}

async function onPush(frame: Frame) {
  switch (frame.code) {
    case Push.SendConfirmed: {
      const waiter = ackWaiters.get(frame.ack)
      if (waiter) {
        ackWaiters.delete(frame.ack)
        waiter(frame.roundTripMs)
      } else {
        earlyAcks.set(frame.ack, frame.roundTripMs)
        setTimeout(() => earlyAcks.delete(frame.ack), 60_000)
      }
      break
    }
    case Push.Advert:
    case Push.PathUpdated: {
      const key = toHex(frame.publicKey)
      if (frame.code === Push.Advert) setState({ lastHeard: { ...state().lastHeard, [key]: Date.now() } })
      await refreshContact(frame.publicKey).catch(() => {})
      break
    }
    case Push.NewAdvert: {
      const key = toHex(frame.contact.publicKey)
      if (isBlockedKey(key)) break
      setState({ lastHeard: { ...state().lastHeard, [key]: Date.now() } })
      // The radio announces every new node this way, whether or not it stored it. One it stored (auto-add) is a contact.
      await refreshContact(frame.contact.publicKey).catch(() => {})
      const { [key]: was, ...rest } = state().discovered
      if (!state().contacts[key]) setState({ discovered: { ...state().discovered, [key]: { contact: frame.contact, at: Date.now() } } })
      else if (was) setState({ discovered: rest })
      break
    }
    case Push.ContactDeleted:
      removeContactLocal(toHex(frame.publicKey))
      break
    case Push.ContactsFull:
      setState({ contactsFull: true })
      toast.warning('Contact storage on the radio is full', {
        description: 'Remove contacts, or enable "overwrite oldest" under Settings → Contacts.',
      })
      break
    case Push.LogRxData:
      onRxLog(frame.snr, frame.rssi, frame.raw)
      break
  }
}

function onRxLog(snr: number, rssi: number, raw: Uint8Array) {
  const packet = decodePacket(raw)
  // A flooded advert's path is sized by the node that sent it. (A zero-hop advert's is empty, and says nothing.)
  if (packet?.advert && (packet.routeType === RouteType.Flood || packet.routeType === RouteType.TransportFlood)) {
    notePathHash(toHex(packet.advert.publicKey), pathHashSize(packet.pathLen), 'advert')
  }
  let note: string | undefined
  let sender: string | undefined
  let channel: string | undefined
  const heard = packet && (packet.payloadType === PayloadType.GrpTxt || packet.payloadType === PayloadType.TxtMsg) ? rememberCopy(packet, snr) : null
  if (packet && heard && packet.payloadType === PayloadType.GrpTxt && packet.channelHash !== undefined) {
    for (const ch of channelByHash.get(packet.channelHash) ?? []) {
      const plain = decryptGroupPayload(ch.secret, packet.payload.subarray(1))
      if (!plain) continue
      const g = parseGroupText(plain)
      note = `${ch.name} · ${g.sender}: ${g.text}`
      sender = g.sender
      channel = ch.name
      const key = `${channelConv(ch.secret)}|${g.timestamp}|${g.text}`
      heard.match = `${key}|${g.sender}`
      const mine = recentOutgoing.get(key)
      if (mine && mine.expires > Date.now() && g.sender === state().selfInfo?.name) {
        heard.messageId = mine.id
        const paths = [...heard.copies]
        void db.messages
          .where('id')
          .equals(mine.id)
          .modify((m) => {
            m.repeats = (m.repeats ?? 0) + 1
            m.paths = paths
          })
      }
      break
    }
  }
  const item: RxLogItem = { id: ++rxSeq, at: Date.now(), snr, rssi, raw, packet, note, sender, channel }
  const log = state().rxLog
  setState({ rxLog: log.length >= 1000 ? [...log.slice(-999), item] : [...log, item] })
}

// ---------------------------------------------------------------------------
// Outgoing
// ---------------------------------------------------------------------------

export function maxTextBytes(convKey: string): number {
  if (parseConv(convKey).kind === 'channel') {
    const name = state().selfInfo?.name ?? ''
    return MAX_TEXT_LEN - utf8(`${name}: `).length
  }
  return MAX_TEXT_LEN
}

function waitAck(tag: number, timeoutMs: number): Promise<number | null> {
  const early = earlyAcks.get(tag)
  if (early !== undefined) {
    earlyAcks.delete(tag)
    return Promise.resolve(early)
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ackWaiters.delete(tag)
      resolve(null)
    }, timeoutMs)
    ackWaiters.set(tag, (rtt) => {
      clearTimeout(timer)
      resolve(rtt < 0 ? null : rtt)
    })
  })
}

export async function sendMessage(convKey: string, text: string, replyTo?: ReplyRef): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed) return
  if (utf8(trimmed).length > maxTextBytes(convKey)) throw new Error('Message is too long for one LoRa packet')
  const { kind, id } = parseConv(convKey)
  if (kind === 'channel') return sendChannel(id, trimmed, replyTo)
  if (kind === 'cli') {
    await sendCli(id, trimmed)
    return
  }
  return sendDirect(id, trimmed, replyTo)
}

async function sendDirect(keyHex: string, text: string, replyTo?: ReplyRef) {
  const deviceKey = state().deviceKey!
  const contact = state().contacts[keyHex]
  if (!contact) throw new Error('This contact is not on the radio')
  const convKey = contactConv(keyHex)
  const ts = nowSecs()
  const id = await addMessage({
    deviceKey,
    convKey,
    direction: 'out',
    text,
    senderName: state().selfInfo?.name,
    senderTimestamp: ts,
    receivedAt: Date.now(),
    status: 'sending',
    attempt: 0,
    replyTo,
    dedupe: `${deviceKey}|${convKey}|${ts}|me|${fnv1a(text)}|${Math.random()}`,
  })
  // A page request shows as the page asked for, without the tag of the copy we have, and a forum post or deletion as
  // where it went.
  const isRoom = contact.type === AdvType.Room
  const asked = isRoom ? requestedPath(text) : null
  const posting = isRoom && !asked ? postedPath(text) : null
  const deleting = isRoom && !asked && !posting ? deletedPath(text) : null
  const mailing = isRoom ? parseMailRequest(text) : null
  const mailTo = mailing && findContactByPrefix(fromHex(mailing.to))
  const preview = asked
    ? `You: GET ${asked}`
    : posting
      ? `You: posted on ${posting}`
      : deleting
        ? `You: deleted a post on ${deleting}`
        : mailing
          ? `You: mail to ${mailTo ? displayName(toHex(mailTo.publicKey), mailTo.name) : mailing.to.slice(0, 8)}`
          : `You: ${text}`
  await bumpConversation(convKey, contact.name, preview, false, false)
  if (id !== null) void deliverDirect(id, contact, text, ts)
}

async function deliverDirect(id: number, contact: Contact, text: string, ts: number) {
  const { maxAttempts, floodOnLastAttempt } = useSettings.getState()
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const client = state().client
    if (!client) break
    try {
      const isLast = attempt === maxAttempts - 1
      if (isLast && attempt > 0 && floodOnLastAttempt && contact.outPathLen !== 0xff) {
        await client.resetPath(contact.publicKey).catch(() => {})
      }
      const sent = await client.sendText(contact.publicKey, text, attempt, TxtType.Plain, ts)
      await db.messages.update(id, { status: 'sent', ackTag: sent.tag, attempt, flood: sent.flood })
      const rtt = await waitAck(sent.tag, Math.max(sent.timeoutMs * 1.25, 4000) + 1500)
      if (rtt !== null) {
        await db.messages.update(id, { status: 'delivered', roundTripMs: rtt })
        return
      }
    } catch (e) {
      console.warn('Send attempt failed', e)
      if (e instanceof MeshCoreError && e.code === 2) break // contact not on radio
    }
  }
  await db.messages.update(id, { status: 'failed' })
}

export async function resend(id: number) {
  const m = await db.messages.get(id)
  if (!m) return
  await db.messages.delete(id)
  await sendMessage(m.convKey, m.text)
}

async function sendChannel(secretHex: string, text: string, replyTo?: ReplyRef, auto = false) {
  const deviceKey = state().deviceKey!
  const client = requireClient()
  const ch = state().channels.find((c) => toHex(c.secret) === secretHex && !isEmptyChannel(c))
  if (!ch) throw new Error('Channel not found on the radio')
  const convKey = channelConv(ch.secret)
  const ts = nowSecs()
  const id = await addMessage({
    deviceKey,
    convKey,
    direction: 'out',
    text,
    senderName: state().selfInfo?.name,
    senderTimestamp: ts,
    receivedAt: Date.now(),
    status: 'sending',
    repeats: 0,
    replyTo,
    auto: auto || undefined,
    dedupe: `${deviceKey}|${convKey}|${ts}|me|${fnv1a(text)}|${Math.random()}`,
  })
  if (id === null) return
  recentOutgoing.set(`${convKey}|${ts}|${text}`, { id, expires: Date.now() + 120_000 })
  await bumpConversation(convKey, ch.name, `You: ${text}`, false, false)
  try {
    await client.sendChannelText(ch.index, text, ts)
    await db.messages.update(id, { status: 'sent' })
  } catch (e) {
    await db.messages.update(id, { status: 'failed' })
    throw e
  }
}

/**
 * The timestamp for the next command to a node. The node ignores a command whose timestamp isn't newer than the last
 * one it took from you (taking it for a retry of that one), so two in the same second would lose the second.
 */
const cliStamps = new Map<string, number>()
function nextCliStamp(keyHex: string) {
  const t = Math.max(nowSecs(), (cliStamps.get(keyHex) ?? 0) + 1)
  cliStamps.set(keyHex, t)
  return t
}

/** After logging in to a node: its first command must be newer than the login, which may have been this second. */
export function noteCliLogin(keyHex: string) {
  cliStamps.set(keyHex, Math.max(cliStamps.get(keyHex) ?? 0, nowSecs()))
}

const cliWaiters = new Map<string, (text: string) => void>()
const cliQueues = new Map<string, Promise<unknown>>()

/**
 * Runs a console command on a node you're logged in to as admin and resolves with its reply. Commands to a node go one
 * at a time, so each reply is the one to its command. The node doesn't acknowledge commands, so one with no reply is
 * sent once more, and the node runs it again if only the reply was lost: only for commands that are safe to repeat.
 */
export function runCli(keyHex: string, command: string): Promise<string> {
  const run = (cliQueues.get(keyHex) ?? Promise.resolve()).catch(() => {}).then(() => runCliNow(keyHex, command))
  cliQueues.set(keyHex, run)
  return run
}

async function runCliNow(keyHex: string, command: string): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const reply = new Promise<string | null>((resolve) => cliWaiters.set(keyHex, resolve))
    try {
      const sent = await sendCli(keyHex, command)
      // The node waits 600 ms before replying, and the reply comes back the way the command went.
      const wait = Math.max(sent.timeoutMs * 1.5, 6000) + 1500
      const text = await Promise.race([reply, new Promise<null>((r) => (timer = setTimeout(() => r(null), wait)))])
      if (text !== null) return text
    } finally {
      clearTimeout(timer)
      cliWaiters.delete(keyHex)
    }
  }
  const name = state().contacts[keyHex]?.name
  throw new Error(`No reply from ${name ?? 'the node'}. Try again, or check you're still logged in.`)
}

async function sendCli(keyHex: string, command: string) {
  const deviceKey = state().deviceKey!
  const client = requireClient()
  const contact = state().contacts[keyHex]
  if (!contact) throw new Error('This node is not in your contacts')
  const convKey = cliConv(keyHex)
  const ts = nextCliStamp(keyHex)
  const id = await addMessage({
    deviceKey,
    convKey,
    direction: 'out',
    text: command,
    senderTimestamp: ts,
    receivedAt: Date.now(),
    status: 'sending',
    txtType: TxtType.CliData,
    dedupe: `${deviceKey}|${convKey}|${ts}|me|${fnv1a(command)}|${Math.random()}`,
  })
  try {
    const sent = await client.sendCliCommand(contact.publicKey, command, ts)
    if (id !== null) await db.messages.update(id, { status: 'sent' })
    return sent
  } catch (e) {
    if (id !== null) await db.messages.update(id, { status: 'failed' })
    throw e
  }
}

export async function markRead(convKey: string) {
  const deviceKey = state().deviceKey
  if (!deviceKey) return
  await touchConversation(deviceKey, convKey, () => ({ unread: 0, mentions: 0, lastReadAt: Date.now() }))
  void updateBadge()
  // Opening an emergency channel clears its alerts.
  toast.dismiss(emergencyToastId(convKey))
  window.meshcore?.app.closeAlert(convKey)
}

export async function saveDraft(convKey: string, draft: string) {
  const deviceKey = state().deviceKey
  if (!deviceKey) return
  await touchConversation(deviceKey, convKey, () => ({ draft }))
}

async function updateBadge() {
  const deviceKey = state().deviceKey
  if (!deviceKey) return
  const rows = await db.conversations.where('deviceKey').equals(deviceKey).toArray()
  window.meshcore?.app.setBadge(rows.filter((r) => !r.muted).reduce((n, r) => n + r.unread, 0))
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

async function notify(title: string, body: string, convKey: string, kind: 'direct' | 'channel' | 'mention') {
  const s = useSettings.getState()
  const enabled = kind === 'direct' ? s.notifyDirect : kind === 'mention' ? s.notifyMentions : s.notifyChannels
  if (!enabled) return
  const ui = useUi.getState()
  if (document.hasFocus() && ui.view === 'chats' && ui.activeConv === convKey) return
  const conv = await db.conversations.get([state().deviceKey!, convKey])
  if (conv?.muted && kind !== 'mention') return
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const options = { body, silent: !s.notifySound, tag: convKey }
  try {
    const n = new Notification(title, options)
    n.onclick = () => {
      window.meshcore?.app.focus()
      useUi.getState().openConversation(convKey)
    }
  } catch {
    // Chrome on Android only shows notifications through the service worker (see public/sw-notifications.js).
    const reg = await navigator.serviceWorker?.getRegistration()
    await reg?.showNotification(title, { ...options, icon: `${import.meta.env.BASE_URL}pwa-192.png`, data: { conv: convKey } })
  }
}

const emergencyToastId = (convKey: string) => `emergency:${convKey}`

/**
 * A message in an emergency channel: a red toast in the app and an urgent system notification, whatever the
 * notification settings, both staying until the chat is opened. A newer message replaces the last one's.
 */
function alertEmergency(channel: string, body: string, convKey: string) {
  const ui = useUi.getState()
  if (document.hasFocus() && ui.view === 'chats' && ui.activeConv === convKey) return
  const title = `Emergency · ${channel}`
  toast.error(title, {
    id: emergencyToastId(convKey),
    description: body,
    icon: createElement(Siren, { className: 'size-4' }),
    richColors: true,
    duration: Infinity,
    closeButton: true,
    action: { label: 'Open', onClick: () => useUi.getState().openConversation(convKey) },
    actionButtonStyle: { background: 'var(--destructive)', color: 'var(--destructive-foreground)' },
  })
  window.meshcore?.app.alert({ title, body, conv: convKey })
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function requireClient(): MeshCoreClient {
  const c = state().client
  if (!c) throw new Error('Connect a radio first')
  return c
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
}

function toCached(deviceKey: string, c: Contact, lastHeardAt?: number): CachedContact {
  return {
    deviceKey,
    key: toHex(c.publicKey),
    name: c.name,
    type: c.type,
    flags: c.flags,
    outPathLen: c.outPathLen,
    outPath: toHex(c.outPath),
    lastAdvert: c.lastAdvert,
    lat: c.lat,
    lon: c.lon,
    lastMod: c.lastMod,
    lastHeardAt,
  }
}

function fromCached(r: CachedContact): Contact {
  return {
    publicKey: fromHex(r.key),
    type: r.type,
    flags: r.flags,
    outPathLen: r.outPathLen,
    outPath: fromHex(r.outPath),
    name: r.name,
    lastAdvert: r.lastAdvert,
    lat: r.lat,
    lon: r.lon,
    lastMod: r.lastMod,
  }
}
