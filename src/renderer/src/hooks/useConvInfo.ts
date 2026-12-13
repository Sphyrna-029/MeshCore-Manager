import { toHex } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import type { ChannelInfo, Contact } from '@/lib/meshcore/types'
import { isEmptyChannel, parseConv } from '@/lib/session'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'

export interface ConvInfo {
  convKey: string
  kind: 'contact' | 'channel' | 'cli'
  title: string
  type: number | 'channel'
  contact?: Contact
  channel?: ChannelInfo
  keyHex: string
  isPublic: boolean
}

export function useConvInfo(convKey: string | null, fallbackTitle?: string): ConvInfo | null {
  const contacts = useMesh((s) => s.contacts)
  const channels = useMesh((s) => s.channels)
  const notes = useNotes((s) => s.notes)
  if (!convKey) return null
  const { kind, id } = parseConv(convKey)
  if (kind === 'channel') {
    const channel = channels.find((c) => !isEmptyChannel(c) && toHex(c.secret) === id)
    const name = channel?.name ?? fallbackTitle ?? 'Channel'
    return {
      convKey,
      kind,
      title: name,
      type: 'channel',
      channel,
      keyHex: id,
      // Public and hashtag channels have keys anyone can derive.
      isPublic: id === '8b3387e9c5cdea6ac9e5edbaa115cd72' || name.startsWith('#'),
    }
  }
  const contact = contacts[id]
  return {
    convKey,
    kind,
    title: contact ? displayName(id, contact.name, notes) : (fallbackTitle ?? `Unknown ${id.slice(0, 8)}`),
    type: contact?.type ?? AdvType.Chat,
    contact,
    keyHex: id,
    isPublic: false,
  }
}
