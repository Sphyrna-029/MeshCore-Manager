import { useMemo, useState } from 'react'
import { AtSign, BellOff, BellRing, Plus, Search } from 'lucide-react'
import { Avatar } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useConversations } from '@/hooks/useConversations'
import { AdvType } from '@/lib/meshcore/constants'
import { toHex } from '@/lib/meshcore/bytes'
import { channelConv, contactConv, isEmptyChannel } from '@/lib/session'
import { formatClock, formatDay } from '@/lib/format'
import { useMesh } from '@/store/mesh'
import { displayName, previewWithNickname, useNotes } from '@/store/notes'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'
import { NewChatDialog } from './NewChatDialog'
import { ChannelDialog } from '../channels/ChannelDialog'

type Filter = 'all' | 'direct' | 'channels' | 'rooms'

const FILTERS: Filter[] = ['all', 'direct', 'channels', 'rooms']

interface Row {
  convKey: string
  title: string
  type: number | 'channel'
  seed: string
  preview?: string
  at: number
  unread: number
  mentions: number
  muted?: boolean
  emergency?: boolean
  /** a room server without posts yet: listed under Rooms only */
  idle?: boolean
}

function matches(r: Row, filter: Filter) {
  if (filter === 'channels') return r.type === 'channel'
  if (filter === 'rooms') return r.type === AdvType.Room
  if (r.idle) return false
  return filter === 'all' || (r.type !== 'channel' && r.type !== AdvType.Room)
}

export function ConversationList() {
  const convs = useConversations()
  const contacts = useMesh((s) => s.contacts)
  const channels = useMesh((s) => s.channels)
  const notes = useNotes((s) => s.notes)
  const active = useUi((s) => s.activeConv)
  const open = useUi((s) => s.openConversation)
  const use24h = useSettings((s) => s.use24h)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [newChat, setNewChat] = useState(false)
  const [newChannel, setNewChannel] = useState(false)

  const rows = useMemo(() => {
    const byKey = new Map(convs.map((c) => [c.convKey, c]))
    const out: Row[] = []
    for (const ch of channels) {
      if (isEmptyChannel(ch)) continue
      const key = channelConv(ch.secret)
      const st = byKey.get(key)
      out.push({
        convKey: key,
        title: ch.name || `Channel ${ch.index}`,
        type: 'channel',
        seed: toHex(ch.secret),
        preview: previewWithNickname(st?.lastPreview),
        at: st?.lastMessageAt ?? 0,
        unread: st?.unread ?? 0,
        mentions: st?.mentions ?? 0,
        muted: st?.muted,
        emergency: st?.emergency,
      })
    }
    for (const st of convs) {
      if (!st.convKey.startsWith('c:') || st.lastMessageAt === 0) continue
      const key = st.convKey.slice(2)
      const c = contacts[key]
      out.push({
        convKey: st.convKey,
        title: c ? displayName(key, c.name, notes) : (st.title ?? key.slice(0, 8)),
        type: c?.type ?? AdvType.Chat,
        seed: key,
        preview: c?.type === AdvType.Room ? previewWithNickname(st.lastPreview) : st.lastPreview,
        at: st.lastMessageAt,
        unread: st.unread,
        mentions: st.mentions,
        muted: st.muted,
      })
    }
    // room servers on the radio that have no posts here yet, so they can be opened from the Rooms tab
    for (const [key, c] of Object.entries(contacts)) {
      if (c.type !== AdvType.Room || byKey.get(contactConv(key))?.lastMessageAt) continue
      out.push({ convKey: contactConv(key), title: displayName(key, c.name, notes), type: AdvType.Room, seed: key, at: 0, unread: 0, mentions: 0, idle: true })
    }
    const needle = q.trim().toLowerCase()
    return out
      .filter((r) => matches(r, filter))
      .filter((r) => !needle || r.title.toLowerCase().includes(needle) || r.preview?.toLowerCase().includes(needle))
      // Emergency channels with unread messages come first.
      .sort((a, b) => Number(urgent(b)) - Number(urgent(a)) || b.at - a.at || a.title.localeCompare(b.title))
  }, [convs, contacts, channels, filter, q, notes])

  return (
    <div className="flex h-full w-full shrink-0 flex-col md:w-[300px] md:border-r">
      <div className="flex h-14 items-center justify-between border-b px-4">
        <h1 className="text-base font-semibold">Chats</h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="size-8" aria-label="New conversation">
              <Plus className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setNewChat(true)}>New direct message…</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setNewChannel(true)}>Add channel…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="space-y-2 border-b p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" className="h-8 pl-8" />
        </div>
        <div className="flex gap-4 text-sm" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'border-b-2 pb-1 capitalize transition-colors duration-150',
                filter === f ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {f}
            </button>
          ))}
        </div>
      </div>
      {/* Rounded rows with a little space around them, like the navigation rail's buttons. */}
      <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {q
              ? 'No matches.'
              : filter === 'channels'
                ? 'No channels on this radio.'
                : filter === 'rooms'
                  ? 'No room servers in your contacts yet.'
                  : 'No conversations yet.'}
          </p>
        ) : (
          rows.map((r) => (
            <button
              key={r.convKey}
              onClick={() => open(r.convKey)}
              className={cn(
                'flex w-full items-center gap-3 rounded-md px-1.5 py-2.5 text-left transition-[color,background-color,box-shadow] duration-150',
                active === r.convKey ? 'bg-accent' : 'hover:bg-accent/60',
                // An emergency channel always has a red border, and it glows while there are unread messages. Both are
                // drawn inside the row, so they don't shift anything; the glow fades inward because the list's edges are
                // too close for it to spread outward.
                r.emergency && 'ring-1 ring-destructive/40 ring-inset',
                urgent(r) && 'shadow-[inset_0_0_12px_-2px_color-mix(in_oklab,var(--destructive)_35%,transparent)]',
              )}
            >
              <span className="relative shrink-0">
                <Avatar name={r.title} seed={r.seed} type={r.type} size={36} />
                {r.unread > 0 && (
                  <span
                    aria-hidden
                    className={cn(
                      'absolute -top-1.5 -right-1.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-medium ring-2 ring-background',
                      r.emergency
                        ? 'bg-destructive text-destructive-foreground'
                        : r.muted
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-primary text-primary-foreground',
                    )}
                  >
                    {r.unread > 99 ? '99+' : r.unread}
                  </span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className={cn('truncate text-sm', r.unread ? 'font-semibold' : 'font-medium')}>{r.title}</span>
                  {r.unread > 0 && <span className="sr-only">{r.unread} unread</span>}
                  {r.emergency ? (
                    <BellRing className="size-3 shrink-0 text-destructive" aria-label="Emergency channel" />
                  ) : (
                    r.muted && <BellOff className="size-3 shrink-0 text-muted-foreground" aria-label="Muted" />
                  )}
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">{r.at ? timeLabel(r.at, use24h) : ''}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs text-muted-foreground">{r.preview ?? (r.type === 'channel' ? 'No messages yet' : r.type === AdvType.Room ? 'No posts yet' : '')}</span>
                  {r.mentions > 0 && <AtSign className="ml-auto size-3.5 shrink-0 text-mention" aria-label="Mentioned" />}
                </div>
              </div>
            </button>
          ))
        )}
      </div>
      <NewChatDialog open={newChat} onOpenChange={setNewChat} onPick={(key) => open(contactConv(key))} />
      <ChannelDialog open={newChannel} onOpenChange={setNewChannel} />
    </div>
  )
}

const urgent = (r: Row) => !!r.emergency && r.unread > 0

function timeLabel(at: number, use24h: boolean) {
  const day = formatDay(at)
  return day === 'Today' ? formatClock(at, use24h) : day
}
