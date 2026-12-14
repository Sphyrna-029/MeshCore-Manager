import { useMemo } from 'react'
import Dexie from 'dexie'
import { create } from 'zustand'
import { toast } from 'sonner'
import { db, touchConversation, type ConversationState, type StoredMessage } from '@/lib/db'
import { AdvType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import type { Contact } from '@/lib/meshcore/types'
import {
  blockId,
  blockedNames,
  entryForAuthor,
  entryForSender,
  findBlockedKey,
  MIN_PREFIX,
  type BlockedNode,
} from '@/lib/blocks'
import { useMesh } from './mesh'
import { displayName } from './notes'

const STORAGE_KEY = 'meshcore-blocked'

function load(): BlockedNode[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(list)) return []
    return list.filter(
      (b): b is BlockedNode =>
        !!b &&
        typeof b.name === 'string' &&
        typeof b.at === 'number' &&
        (b.key === undefined || (typeof b.key === 'string' && b.key.length >= MIN_PREFIX)) &&
        (b.key !== undefined || b.name !== ''),
    )
  } catch {
    return []
  }
}

/**
 * Nodes whose messages are ignored on this computer, for every radio. Read synchronously at start-up, so the
 * block applies to messages the radio hands over while the app is still syncing.
 */
export const useBlocks = create<{ list: BlockedNode[] }>(() => ({ list: load() }))

function save(list: BlockedNode[]) {
  useBlocks.setState({ list })
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    /* storage full or disabled */
  }
}

/** The name to show for an entry: your nickname for it, else the name it used. */
export const blockLabel = (b: BlockedNode) => (b.key ? displayName(b.key, b.name) : b.name)

/** Blocks a node, with an Undo. Use the helpers below when there's a contact, sender name or author to go on. */
export function blockNode(entry: Omit<BlockedNode, 'at'>) {
  const id = blockId(entry)
  const list = useBlocks.getState().list
  if (list.some((b) => blockId(b) === id)) return
  // A name-only entry for this contact's name is replaced by the keyed one.
  const kept = entry.key ? list.filter((b) => b.key !== undefined || b.name !== entry.name) : list
  const removed = list.filter((b) => !kept.includes(b))
  const added: BlockedNode = { ...entry, at: Date.now() }
  save([...kept, added])
  void updateConversations().catch((e) => console.warn('Could not update conversations after a block', e))
  toast(`Blocked ${blockLabel(added)}`, {
    description: 'Its messages are ignored on this computer.',
    action: {
      label: 'Undo',
      onClick: () => save([...useBlocks.getState().list.filter((b) => blockId(b) !== id), ...removed]),
    },
  })
}

export function unblock(id: string) {
  const list = useBlocks.getState().list
  const gone = list.find((b) => blockId(b) === id)
  if (!gone) return
  save(list.filter((b) => b !== gone))
  toast(`Unblocked ${blockLabel(gone)}`, { description: 'New messages from it will come through.' })
}

export const blockContact = (c: Contact) => blockNode({ key: toHex(c.publicKey), name: c.name, type: c.type })

/** Blocks a channel sender, known only by the name it posts under. */
export const blockSender = (name: string) => blockNode(entryForSender(name, useMesh.getState().contacts))

/** Blocks a room post's author, known by a key prefix. */
export const blockAuthor = (prefix: string, name: string) => blockNode(entryForAuthor(prefix, name, useMesh.getState().contacts))

// Checks for incoming messages.

export const isBlockedKey = (key: string) => !!findBlockedKey(useBlocks.getState().list, key)

let nameCache: { list: unknown; contacts: unknown; names: Set<string> } | null = null
function names(list: BlockedNode[], contacts: Record<string, Contact>): Set<string> {
  if (nameCache?.list !== list || nameCache.contacts !== contacts) nameCache = { list, contacts, names: blockedNames(list, contacts) }
  return nameCache.names
}

export const isBlockedSender = (name: string) => names(useBlocks.getState().list, useMesh.getState().contacts).has(name)

/**
 * Channel and room messages from a blocked sender are hidden, so they come off the unread counts, and a
 * conversation whose latest message is one of them falls back to the newest message still shown.
 */
async function updateConversations() {
  const { deviceKey, contacts } = useMesh.getState()
  if (!deviceKey) return
  for (const conv of await db.conversations.where('deviceKey').equals(deviceKey).toArray()) {
    const channel = conv.convKey.startsWith('ch:')
    const room = conv.convKey.startsWith('c:') && contacts[conv.convKey.slice(2)]?.type === AdvType.Room
    if (!channel && !room) continue
    const hidden = (m: StoredMessage) =>
      m.direction === 'in' && (channel ? !!m.senderName && isBlockedSender(m.senderName) : !!m.senderKey && isBlockedKey(m.senderKey))
    const newestFirst = () =>
      db.messages
        .where('[deviceKey+convKey+receivedAt]')
        .between([deviceKey, conv.convKey, Dexie.minKey], [deviceKey, conv.convKey, Dexie.maxKey])
        .reverse()
    const patch: Partial<ConversationState> = {}

    if (conv.unread > 0 || conv.mentions > 0) {
      const unseen = await newestFirst()
        .until((m) => m.receivedAt <= conv.lastReadAt)
        .filter(hidden)
        .toArray()
      if (unseen.length) {
        patch.unread = Math.max(0, conv.unread - unseen.length)
        patch.mentions = Math.max(0, conv.mentions - unseen.filter((m) => m.mentionsMe).length)
      }
    }

    const newest = await newestFirst().first()
    if (newest && hidden(newest)) {
      const shown = await newestFirst()
        .filter((m) => !hidden(m))
        .first()
      // Blank rather than "No messages yet": there are messages, just none shown.
      const preview = !shown ? '' : shown.direction === 'out' ? `You: ${shown.text}` : `${shown.senderName}: ${shown.text}`
      patch.lastPreview = preview.replace(/@\[([^\]]+)\]/g, '@$1').slice(0, 120)
    }

    if (Object.keys(patch).length) await touchConversation(deviceKey, conv.convKey, () => patch)
  }
}

// Hooks for views.

/** The entry blocking this key, if any. */
export function useBlockedKey(key: string | undefined): BlockedNode | undefined {
  const list = useBlocks((s) => s.list)
  return useMemo(() => (key ? findBlockedKey(list, key) : undefined), [list, key])
}

/** Tests for whether a channel or room message comes from someone blocked. */
export function useBlockFilter() {
  const list = useBlocks((s) => s.list)
  const contacts = useMesh((s) => s.contacts)
  return useMemo(() => {
    if (!list.length) return null
    const hidden = names(list, contacts)
    return {
      sender: (name: string | undefined) => !!name && hidden.has(name),
      key: (key: string | undefined) => !!key && !!findBlockedKey(list, key),
    }
  }, [list, contacts])
}
