import { useEffect, useMemo } from 'react'
import { Megaphone, Plug, Unplug } from 'lucide-react'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { NodeIcon } from '@/components/NodeIcon'
import { useConversations } from '@/hooks/useConversations'
import { AdvType } from '@/lib/meshcore/constants'
import { channelConv, contactConv, disconnect, isEmptyChannel } from '@/lib/session'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'
import { useUi, type View } from '@/store/ui'
import { NAV, sendAdvert, useConnection } from './NavRail'

/**
 * Every typed word must appear in the item. Matches at the start of a word rank first. cmdk's default fuzzy match
 * lets "rid" find "Old Hiker" and "Switch radio".
 */
function filter(value: string, search: string) {
  const v = ` ${value.toLowerCase()}`
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.every((w) => v.includes(w))) return 0
  return words.every((w) => v.includes(` ${w}`)) ? 1 : 0.5
}

/** Ctrl+K: jump to any chat, node or section, or run a radio action, from anywhere. */
export function QuickSwitcher() {
  const open = useUi((s) => s.switcherOpen)
  const set = useUi((s) => s.set)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        set({ switcherOpen: !useUi.getState().switcherOpen })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [set])

  return (
    <CommandDialog open={open} onOpenChange={(o) => set({ switcherOpen: o })} title="Search" description="Find a chat, contact, section or action" filter={filter}>
      {open && <Results close={() => set({ switcherOpen: false })} />}
    </CommandDialog>
  )
}

function Results({ close }: { close: () => void }) {
  const contacts = useMesh((s) => s.contacts)
  const channels = useMesh((s) => s.channels)
  const notes = useNotes((s) => s.notes)
  const convs = useConversations()
  const { status, online } = useConnection()
  const ui = useUi.getState()

  const { chats, nodes } = useMemo(() => {
    const at = new Map(convs.map((c) => [c.convKey, c.lastMessageAt]))
    const chats: Array<{ convKey: string; title: string; search: string; type: number | 'channel'; at: number }> = []
    const nodes: Array<{ key: string; title: string; search: string; type: number }> = []
    for (const ch of channels) {
      if (isEmptyChannel(ch)) continue
      const convKey = channelConv(ch.secret)
      const title = ch.name || `Channel ${ch.index}`
      chats.push({ convKey, title, search: `${title} channel ${ch.index}`, type: 'channel', at: at.get(convKey) ?? 0 })
    }
    for (const [key, c] of Object.entries(contacts)) {
      const title = displayName(key, c.name, notes)
      // A short key prefix keeps values unique and lets a key be searched without every hex digit matching.
      const search = `${title} ${c.name} ${key.slice(0, 8)}`
      if (c.type === AdvType.Chat || c.type === AdvType.Room) chats.push({ convKey: contactConv(key), title, search, type: c.type, at: at.get(contactConv(key)) ?? 0 })
      else nodes.push({ key, title, search, type: c.type })
    }
    chats.sort((a, b) => b.at - a.at || a.title.localeCompare(b.title))
    nodes.sort((a, b) => a.title.localeCompare(b.title))
    return { chats, nodes }
  }, [contacts, channels, notes, convs])

  const run = (fn: () => void) => () => {
    close()
    fn()
  }
  const go = (view: View) => run(() => ui.set({ view }))

  return (
    <>
      <CommandInput placeholder="Find a chat, contact or action" />
      <CommandList className="max-h-[min(420px,60vh)]">
        <CommandEmpty>Nothing found.</CommandEmpty>
        {chats.length > 0 && (
          <CommandGroup heading="Chats">
            {chats.map((c) => (
              <CommandItem key={c.convKey} value={c.search} onSelect={run(() => ui.openConversation(c.convKey))}>
                <NodeIcon type={c.type} className="text-muted-foreground" />
                <span className="truncate">{c.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {nodes.length > 0 && (
          <CommandGroup heading="Repeaters and sensors">
            {nodes.map((n) => (
              <CommandItem key={n.key} value={n.search} onSelect={run(() => ui.set({ view: 'contacts', detailKey: n.key }))}>
                <NodeIcon type={n.type} className="text-muted-foreground" />
                <span className="truncate">{n.title}</span>
                <span className="ml-auto font-mono text-xs text-muted-foreground">{n.key.slice(0, 8)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Go to">
          {NAV.map(({ view, label, icon: Icon }) => (
            <CommandItem key={view} value={label} onSelect={go(view)}>
              <Icon className="text-muted-foreground" />
              {label}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Radio">
          {online && (
            <>
              <CommandItem value="advert zero-hop neighbours" onSelect={run(() => void sendAdvert(false))}>
                <Megaphone className="text-muted-foreground" />
                Send a zero-hop advert
              </CommandItem>
              <CommandItem value="advert flood whole mesh" onSelect={run(() => void sendAdvert(true))}>
                <Megaphone className="text-muted-foreground" />
                Send a flood advert
              </CommandItem>
            </>
          )}
          <CommandItem value="connect switch radio" onSelect={run(() => ui.set({ connectOpen: true }))}>
            <Plug className="text-muted-foreground" />
            {status === 'disconnected' ? 'Connect a radio…' : 'Switch radio…'}
          </CommandItem>
          {online && (
            <CommandItem value="disconnect radio" onSelect={run(() => void disconnect())}>
              <Unplug className="text-muted-foreground" />
              Disconnect
            </CommandItem>
          )}
        </CommandGroup>
      </CommandList>
    </>
  )
}
