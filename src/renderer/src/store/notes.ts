import { create } from 'zustand'
import { db, type ContactNote } from '@/lib/db'
import type { Contact } from '@/lib/meshcore/types'
import { toHex } from '@/lib/meshcore/bytes'
import { useMesh } from './mesh'

export const NICKNAME_MAX = 40
export const NOTE_MAX = 2000

/** Nicknames and notes, keyed by full public key hex. Loaded once at start-up. */
export const useNotes = create<{ notes: Record<string, ContactNote> }>(() => ({ notes: {} }))

export async function loadNotes() {
  const all = await db.notes.toArray()
  useNotes.setState({ notes: Object.fromEntries(all.map((n) => [n.key, n])) })
}

export async function saveNote(key: string, patch: { nickname?: string; note?: string }) {
  const prev = useNotes.getState().notes[key]
  const nickname = (patch.nickname ?? prev?.nickname ?? '').trim().slice(0, NICKNAME_MAX)
  const note = (patch.note ?? prev?.note ?? '').trimEnd().slice(0, NOTE_MAX)
  if (nickname === (prev?.nickname ?? '') && note === (prev?.note ?? '')) return
  const { [key]: _old, ...rest } = useNotes.getState().notes
  if (!nickname && !note) {
    useNotes.setState({ notes: rest })
    await db.notes.delete(key)
    return
  }
  const next: ContactNote = { key, updatedAt: Date.now(), ...(nickname && { nickname }), ...(note && { note }) }
  useNotes.setState({ notes: { ...rest, [key]: next } })
  await db.notes.put(next)
}

/** The name to show for a node: your nickname for it, else the name it advertises. */
export function displayName(key: string, radioName: string, notes = useNotes.getState().notes): string {
  return notes[key]?.nickname || radioName || key.slice(0, 8)
}

export const contactName = (c: Contact, notes = useNotes.getState().notes) => displayName(toHex(c.publicKey), c.name, notes)

/** Subscribes to nickname changes. */
export function useDisplayName(key: string, radioName: string): string {
  const nickname = useNotes((s) => s.notes[key]?.nickname)
  return nickname || radioName || key.slice(0, 8)
}

// Channel and room senders arrive as names, not keys. A nickname applies when exactly one contact advertises that name.
let senderCache: { contacts: unknown; notes: unknown; map: Map<string, string> } | null = null
function nicknamesBySender(contacts: Record<string, Contact>, notes: Record<string, ContactNote>): Map<string, string> {
  if (senderCache?.contacts === contacts && senderCache.notes === notes) return senderCache.map
  const byName = new Map<string, string[]>()
  for (const [key, c] of Object.entries(contacts)) byName.set(c.name, [...(byName.get(c.name) ?? []), key])
  const map = new Map<string, string>()
  for (const [name, keys] of byName) {
    const nickname = keys.length === 1 ? notes[keys[0]]?.nickname : undefined
    if (nickname) map.set(name, nickname)
  }
  senderCache = { contacts, notes, map }
  return map
}

/** Stored and shown as the sender of a channel message that carries no name. */
export const UNKNOWN_SENDER = 'Unknown'

/** Senders without a name can't be told apart: two nameless messages may come from different nodes. */
export const isNameless = (name: string | undefined) => !name || name === UNKNOWN_SENDER

export function senderName(name: string): string {
  return nicknamesBySender(useMesh.getState().contacts, useNotes.getState().notes).get(name) ?? name
}

export function useSenderName(name: string | undefined): string | undefined {
  const notes = useNotes((s) => s.notes)
  const nickname = useMesh((s) => (name ? nicknamesBySender(s.contacts, notes).get(name) : undefined))
  return nickname ?? name
}

/** Channel and room previews start with "Sender: ". Shows your nickname for the sender. */
export function previewWithNickname(preview: string | undefined): string | undefined {
  const i = preview?.indexOf(': ') ?? -1
  if (!preview || i <= 0) return preview
  const name = preview.slice(0, i)
  const shown = senderName(name)
  return shown === name ? preview : shown + preview.slice(i)
}
