import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowDown, Ban, Bell, BellOff, BellRing, Bot, ChevronLeft, Globe, Mail, MessageSquare, MoreHorizontal, Search, WifiOff, X } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { useConvInfo } from '@/hooks/useConvInfo'
import { db, touchConversation } from '@/lib/db'
import { formatDay, relativeTime } from '@/lib/format'
import { AdvType } from '@/lib/meshcore/constants'
import { hopLabel } from '@/lib/meshcore/path'
import { errorText, markRead, refreshChannels, requireClient } from '@/lib/session'
import { logoutFrom, roleName } from '@/lib/remote'
import { useMesh } from '@/store/mesh'
import { isNameless } from '@/store/notes'
import { useUi } from '@/store/ui'
import { useAutoReplies } from '@/store/autoReplies'
import { blockId, type BlockedNode } from '@/lib/blocks'
import { cn } from '@/lib/utils'
import { collectPages, isPageTraffic, parseChunk } from '@/lib/webpage'
import { collectMail, isMailTraffic, unreadMail } from '@/lib/mail'
import { mailBoxOf, useMailBox } from '@/store/mailBox'
import { setOffline, usePageTrails } from '@/store/pageTrails'
import { blockContact, blockNode, unblock, useBlockFilter, useBlockedKey } from '@/store/blocks'
import { Composer } from './Composer'
import { MessageBubble } from './MessageBubble'
import { MailView } from './MailView'
import { roomViews, type RoomView } from '@/lib/roomFeatures'
import { useRoomFeatures } from '@/store/roomFeatures'
import { PageView } from './PageView'
import { RoomSettings } from './RoomSettings'
import { RoomLogin } from './RoomLogin'
import { RenameChannelDialog, ShareChannelDialog } from '../channels/ChannelDialog'
import { AutoReplyDialog } from '../channels/AutoReplyDialog'

const PAGE = 200
const GROUP_GAP_MS = 5 * 60_000
const EMERGENCY_HINT = 'Emergency channel: always alerts you. Turn it off in the menu.'

export function ChatPane({ convKey }: { convKey: string }) {
  const deviceKey = useMesh((s) => s.deviceKey)!
  const status = useMesh((s) => s.status)
  const selfName = useMesh((s) => s.selfInfo?.name)
  const lastHeard = useMesh((s) => s.lastHeard)
  const logins = useMesh((s) => s.logins)
  const conv = useLiveQuery(() => db.conversations.get([deviceKey, convKey]), [deviceKey, convKey])
  const info = useConvInfo(convKey, conv?.title)
  const [limit, setLimit] = useState(PAGE)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [shareOpen, setShareOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [autoOpen, setAutoOpen] = useState(false)
  const autoReplying = useAutoReplies((s) => s.rules.some((r) => r.conv === convKey && r.enabled))
  const [confirm, setConfirm] = useState<'clear' | 'remove' | null>(null)
  /** A room's settings, for its admin: in place of the page, chat or mail until closed. */
  const [settingsOpen, setSettingsOpen] = useState(false)
  useEffect(() => setSettingsOpen(false), [convKey])
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const [showJump, setShowJump] = useState(false)

  const messages =
    useLiveQuery(
      () =>
        db.messages
          .where('[deviceKey+convKey+receivedAt]')
          .between([deviceKey, convKey, Dexie.minKey], [deviceKey, convKey, Dexie.maxKey])
          .reverse()
          .limit(limit)
          .toArray()
          .then((rows) => rows.reverse()),
      [deviceKey, convKey, limit],
    ) ?? []

  // Channel and room posts from blocked senders stay hidden, including ones saved before the block.
  const blockFilter = useBlockFilter()
  const group = info?.kind === 'channel' ? 'channel' : info?.contact?.type === AdvType.Room ? 'room' : null
  const visible = useMemo(() => {
    if (!blockFilter || !group) return messages
    const hide = (m: (typeof messages)[number]) =>
      m.direction === 'in' && (group === 'channel' ? blockFilter.sender(m.senderName) : blockFilter.key(m.senderKey))
    return messages.filter((m) => !hide(m))
  }, [messages, blockFilter, group])
  /** A direct chat or room you blocked. Its history stays; new messages are ignored. */
  const blocked = useBlockedKey(info?.kind === 'contact' ? info.keyHex : undefined)

  // A room that serves web pages: its page requests and chunks belong to the page view, not the chat.
  const roomConv = group === 'room'
  const hasPages = useMemo(() => roomConv && messages.some((m) => m.direction === 'in' && parseChunk(m.text) !== null), [messages, roomConv])
  // Its mailbox: mail it kept for us, and what we left.
  const roomKey = roomConv ? info?.keyHex : undefined
  const hasMail = useMemo(() => !!roomKey && messages.some((m) => isMailTraffic(m, roomKey)), [messages, roomKey])
  // What the room has on, if it said: its admin can turn chat, pages, the forum and mail off.
  const features = useRoomFeatures((s) => (roomKey ? s.rooms[roomKey] : undefined))
  const adminHere = !!roomKey && !!logins[roomKey]?.isAdmin
  const views = roomConv ? roomViews(features, { isAdmin: adminHere, hasPages, hasMail }) : []
  const chat = useMemo(
    () => (roomConv ? visible.filter((m) => !isPageTraffic(m) && !(roomKey && isMailTraffic(m, roomKey))) : visible),
    [visible, roomConv, roomKey],
  )
  const chosenView = conv?.roomView ?? (hasPages || (features && !features.chat) ? 'page' : 'chat')
  // A view the room has turned off goes to the first one still on; with none on, the room has nothing to show.
  const roomView: RoomView | 'none' = !roomConv ? 'chat' : views.includes(chosenView) ? chosenView : views.length ? views[0] : 'none'
  const showPage = roomView === 'page'
  const showMail = roomView === 'mail'
  const showNone = roomView === 'none'
  const mailBox = useMailBox((s) => s.rooms[convKey])
  /** Unread mail, shown on the Mail tab. */
  const newMail = useMemo(
    () => (roomKey && hasMail ? unreadMail(collectMail(messages, roomKey, Math.floor(Date.now() / 1000)), mailBoxOf(mailBox, convKey)) : 0),
    [messages, roomKey, hasMail, mailBox, convKey],
  )
  /** Pages with a whole copy saved here, which offline mode can show. */
  const savedPages = useMemo(
    () => (roomConv ? new Set(collectPages(messages).filter((p) => p.complete).map((p) => p.path)).size : 0),
    [messages, roomConv],
  )
  // Not logged in to a room: its login form takes the place of the page and chat, unless you chose offline mode, which
  // shows what's saved here and sends nothing. Logging in ends offline mode.
  const loggedIn = !!info?.keyHex && !!logins[info.keyHex]
  const offlineChosen = usePageTrails((s) => !!s.offline[convKey])
  const offline = roomConv && !loggedIn && !blocked && offlineChosen
  const gated = roomConv && !loggedIn && !blocked && !offlineChosen
  useEffect(() => {
    if (loggedIn && offlineChosen) setOffline(convKey, false)
  }, [loggedIn, offlineChosen, convKey])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return chat
    return chat.filter((m) => m.text.toLowerCase().includes(q) || m.senderName?.toLowerCase().includes(q))
  }, [chat, search])

  // Mark read while open and focused.
  useEffect(() => {
    if (conv && (conv.unread > 0 || conv.mentions > 0) && document.hasFocus()) void markRead(convKey)
  }, [conv?.unread, conv?.mentions, convKey])
  useEffect(() => {
    const onFocus = () => void markRead(convKey)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [convKey])

  // While the view is at the bottom it follows the newest message. Scrolling up stops that until you scroll back down.
  // A message you send always brings you back down; a new search starts at its newest match.
  const oldest = filtered[0]
  const newest = filtered.at(-1)
  const shown = useRef<{ oldest?: number; newest?: number; search: string }>({ search })
  /** The top message when older history was asked for, and how far below the top of the view it was. */
  const anchor = useRef<{ id: number; offset: number } | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    const prev = shown.current
    shown.current = { oldest: oldest?.id, newest: newest?.id, search }
    if (!el) return
    const searched = search !== prev.search
    const added = newest?.id !== prev.newest
    if (searched || added) anchor.current = null
    if (searched || (added && newest?.direction === 'out')) atBottom.current = true
    // Older history loaded above: keep the message you were reading where it was.
    const keep = anchor.current
    if (keep && oldest?.id !== prev.oldest) {
      anchor.current = null
      const at = document.getElementById(`msg-${keep.id}`)
      if (at) el.scrollTop += offsetIn(el, at) - keep.offset
      return
    }
    if (!searched && !added) return
    if (atBottom.current) {
      el.scrollTop = el.scrollHeight
      setShowJump(false)
    } else if (added && newest) setShowJump(true)
  }, [oldest, newest, search])

  // Pictures loading, bubbles growing (relays heard, delivery state), the composer growing or the window resizing all
  // change heights without a new message. Stay at the bottom through those too.
  const follow = useCallback((list: HTMLDivElement | null) => {
    const el = list?.parentElement
    if (!list || !el) return
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(list)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    if (atBottom.current) setShowJump(false)
    if (el.scrollTop < 40 && messages.length >= limit && !anchor.current) {
      const top = filtered[0]?.id !== undefined ? document.getElementById(`msg-${filtered[0].id}`) : null
      if (top) anchor.current = { id: filtered[0].id!, offset: offsetIn(el, top) }
      setLimit((l) => l + PAGE)
    }
  }

  // Back from the page view or the login form, the chat opens at its newest message.
  useLayoutEffect(() => {
    const el = scroller.current
    if (showPage || showMail || showNone || settingsOpen || gated || !el) return
    el.scrollTop = el.scrollHeight
    atBottom.current = true
  }, [showPage, showMail, showNone, settingsOpen, gated])

  const jump = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    atBottom.current = true
    setShowJump(false)
  }

  const mentionNames = useMemo(() => {
    const names = new Set<string>()
    for (const m of visible) if (m.direction === 'in' && m.senderName) names.add(m.senderName)
    return [...names]
  }, [visible])

  if (!info) return null
  const contact = info.contact
  const isRoom = contact?.type === AdvType.Room
  const isGroup = info.kind === 'channel' || isRoom
  const login = info.keyHex ? logins[info.keyHex] : undefined
  const online = status === 'connected'
  const showSettings = settingsOpen && isRoom && !!login?.isAdmin

  const subtitle =
    info.kind === 'channel'
      ? info.isPublic
        ? 'Public channel · anyone can read'
        : 'Private channel'
      : contact
        ? [
            isRoom ? 'Room server' : contact.type === AdvType.Repeater ? 'Repeater' : 'Companion',
            hopLabel(contact.outPathLen),
            lastHeard[info.keyHex] ? `heard ${relativeTime(lastHeard[info.keyHex])}` : contact.lastAdvert ? `advert ${relativeTime(contact.lastAdvert * 1000)}` : null,
            isRoom && login ? `logged in · ${roleName(login)}` : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : 'Not in your contacts'

  async function setRoomView(view: 'page' | 'chat' | 'mail') {
    setSearch('')
    setSearchOpen(false)
    await touchConversation(deviceKey, convKey, () => ({ roomView: view }))
  }

  async function toggleMute() {
    await touchConversation(deviceKey, convKey, (p) => ({ muted: !p.muted }))
  }

  // An emergency channel can't be muted: marking one unmutes it.
  async function setEmergency(on: boolean) {
    await touchConversation(deviceKey, convKey, () => (on ? { emergency: true, muted: false } : { emergency: false }))
    if (on) {
      toast.success(`${info?.title ?? 'This channel'} is an emergency channel`, {
        description: 'Its messages alert you in red, even with notifications off, until you open the chat. Set on this computer only.',
      })
    }
  }

  async function clearHistory() {
    await db.messages
      .where('[deviceKey+convKey+receivedAt]')
      .between([deviceKey, convKey, Dexie.minKey], [deviceKey, convKey, Dexie.maxKey])
      .delete()
    await touchConversation(deviceKey, convKey, () => ({ lastPreview: undefined, unread: 0, mentions: 0 }))
    toast.success('History cleared')
  }

  async function removeChannel() {
    if (!info?.channel) return
    try {
      await requireClient().deleteChannel(info.channel.index)
      await refreshChannels()
      useUi.getState().set({ activeConv: null })
      toast.success(`Left ${info.channel.name}`)
    } catch (e) {
      toast.error('Could not remove channel', { description: errorText(e) })
    }
  }

  let lastDay = ''
  return (
    <div className="flex h-full flex-col">
      <header className="box-content flex h-14 shrink-0 items-center gap-3 border-b pt-[env(safe-area-inset-top)] pr-2 pl-1 md:px-4">
        <Button size="icon" variant="ghost" className="-mr-2 size-10 md:hidden" aria-label="Back to chats" onClick={() => useUi.getState().set({ activeConv: null })}>
          <ChevronLeft className="size-5" />
        </Button>
        <Avatar name={info.title} seed={info.keyHex} type={info.type} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{info.title}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {conv?.emergency && <span className="font-medium text-destructive">Emergency · </span>}
            {subtitle}
          </p>
        </div>
        {isRoom && !gated && (
          <div className="flex shrink-0 rounded-md bg-muted p-0.5" role="group" aria-label="Room view">
            {(
              [
                ['page', 'Page', Globe],
                ['chat', 'Chat', MessageSquare],
                ['mail', 'Mail', Mail],
              ] as const
            )
              .filter(([view]) => views.includes(view))
              .map(([view, label, Icon]) => (
              <Button
                key={view}
                size="sm"
                variant="ghost"
                aria-pressed={roomView === view}
                aria-label={view === 'mail' && newMail ? `Mail, ${newMail} unread` : undefined}
                className={cn('relative h-7 gap-1.5 px-2 text-xs', roomView === view && 'bg-background shadow-sm hover:bg-background')}
                onClick={() => {
                  setSettingsOpen(false)
                  void setRoomView(view)
                }}
              >
                <Icon className="size-3.5" />
                <span className="hidden sm:inline">{label}</span>
                {view === 'mail' && newMail > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                    {newMail}
                  </span>
                )}
              </Button>
            ))}
          </div>
        )}
        {showPage || showMail || showNone || showSettings || gated ? null : searchOpen ? (
          <div className="flex items-center gap-1">
            <Input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search messages"
              className="h-8 w-32 sm:w-56"
              onKeyDown={(e) => e.key === 'Escape' && (setSearch(''), setSearchOpen(false))}
            />
            <Button size="icon" variant="ghost" className="size-8" aria-label="Close search" onClick={() => (setSearch(''), setSearchOpen(false))}>
              <X className="size-4" />
            </Button>
          </div>
        ) : (
          <Button size="icon" variant="ghost" className="size-8" aria-label="Search messages" onClick={() => setSearchOpen(true)}>
            <Search className="size-4" />
          </Button>
        )}
        {info.channel && autoReplying && (
          <Button size="icon" variant="ghost" className="size-8" aria-label="Auto replies are on" title="Auto replies are on" onClick={() => setAutoOpen(true)}>
            <Bot className="size-4" />
          </Button>
        )}
        {conv?.emergency ? (
          <span role="img" className="flex size-8 items-center justify-center text-destructive" aria-label={EMERGENCY_HINT} title={EMERGENCY_HINT}>
            <BellRing className="size-4" />
          </span>
        ) : (
          <Button size="icon" variant="ghost" className="size-8" aria-label={conv?.muted ? 'Unmute' : 'Mute'} onClick={() => void toggleMute()}>
            {conv?.muted ? <BellOff className="size-4" /> : <Bell className="size-4" />}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="size-8" aria-label="More">
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {contact && (
              <DropdownMenuItem onClick={() => useUi.getState().set({ view: 'contacts', detailKey: info.keyHex })}>
                Contact details
              </DropdownMenuItem>
            )}
            {isRoom && login?.isAdmin && (
              <DropdownMenuItem disabled={!online} onClick={() => setSettingsOpen(true)}>
                Room settings
              </DropdownMenuItem>
            )}
            {isRoom && login && <DropdownMenuItem onClick={() => void logoutFrom(contact!)}>Log out of room</DropdownMenuItem>}
            {info.channel && (
              <>
                <DropdownMenuCheckboxItem checked={!!conv?.emergency} onCheckedChange={(on) => void setEmergency(on)}>
                  Emergency channel
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem onClick={() => setAutoOpen(true)}>Auto replies…</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setShareOpen(true)}>Share channel…</DropdownMenuItem>
                <DropdownMenuItem disabled={!online} onClick={() => setRenameOpen(true)}>
                  Rename…
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setConfirm('clear')}>Clear history on this computer</DropdownMenuItem>
            {info.kind === 'contact' &&
              (blocked ? (
                <DropdownMenuItem onClick={() => unblock(blockId(blocked))}>Unblock</DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => (contact ? blockContact(contact) : blockNode({ key: info.keyHex, name: info.title }))}
                >
                  Block
                </DropdownMenuItem>
              ))}
            {info.channel && (
              <DropdownMenuItem variant="destructive" disabled={!online} onClick={() => setConfirm('remove')}>
                Remove channel from radio
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {blocked && <BlockedBar entry={blocked} />}

      {offline && (
        <div className="flex items-center gap-3 border-b bg-muted px-4 py-2">
          <WifiOff className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">Offline mode: saved pages and posts only. Nothing is sent to the room.</span>
          <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => setOffline(convKey, false)}>
            Log in
          </Button>
        </div>
      )}

      {showSettings && contact ? (
        <div className="min-h-0 flex-1">
          <RoomSettings contact={contact} onClose={() => setSettingsOpen(false)} />
        </div>
      ) : gated && contact ? (
        <RoomLogin
          contact={contact}
          title={info.title}
          online={online}
          savedPages={savedPages}
          onOffline={() => {
            setOffline(convKey, true)
            void setRoomView('page')
          }}
        />
      ) : showMail && contact ? (
        <div className="min-h-0 flex-1">
          <MailView
            convKey={convKey}
            contact={contact}
            messages={messages}
            canSend={online && !!login && !blocked}
            mayLeave={!!login && (login.isAdmin || ((login.aclPermissions ?? 0) & 3) >= 2)}
            mailOff={!!features && !features.mail}
          />
        </div>
      ) : showNone ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <p className="max-w-sm text-center text-sm text-muted-foreground">
            Nothing is on in this room right now. Its admin has turned chat, pages and mail off.
          </p>
        </div>
      ) : showPage && contact ? (
        <div className="min-h-0 flex-1">
          <PageView
            convKey={convKey}
            contact={contact}
            messages={messages}
            canSend={online && !!login && !blocked}
            isAdmin={!!login?.isAdmin}
            offline={offline}
          />
        </div>
      ) : (
        <div className="relative min-h-0 flex-1">
          <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto">
            <div ref={follow} className="py-4">
              {filtered.length === 0 && (
                <p className="mt-10 text-center text-sm text-muted-foreground">
                  {search ? 'No messages match.' : info.kind === 'channel' ? 'No messages in this channel yet.' : 'No messages yet. Say hello.'}
                </p>
              )}
              {filtered.map((m, i) => {
                const prev = filtered[i - 1]
                const day = formatDay(m.receivedAt)
                const newDay = day !== lastDay
                lastDay = day
                const showName =
                  newDay ||
                  !prev ||
                  prev.direction !== m.direction ||
                  prev.senderName !== m.senderName ||
                  // Nameless senders can't be told apart, so their messages are never run together as one person's.
                  (isGroup && m.direction === 'in' && isNameless(m.senderName)) ||
                  m.receivedAt - prev.receivedAt > GROUP_GAP_MS
                return (
                  <Fragment key={m.id}>
                    {newDay && (
                      <div className="my-3 flex items-center gap-3 px-4 text-xs text-muted-foreground">
                        <div className="h-px flex-1 bg-border" />
                        {day}
                        <div className="h-px flex-1 bg-border" />
                      </div>
                    )}
                    <MessageBubble m={m} showName={showName} isGroup={isGroup} isPublic={info.isPublic} selfName={selfName} highlight={search || undefined} />
                  </Fragment>
                )
              })}
            </div>
          </div>
          {showJump && (
            <Button size="sm" variant="outline" className="absolute right-4 bottom-3 shadow-[0_2px_8px_rgba(0,0,0,0.08)]" onClick={jump}>
              <ArrowDown className="size-4" /> Latest
            </Button>
          )}
        </div>
      )}

      {!showPage && !showMail && !showNone && !showSettings && !gated && (
        <Composer
          convKey={convKey}
          disabled={!online || (!contact && info.kind === 'contact') || (isRoom && !login)}
          placeholder={
            !online
              ? 'Connect a radio to send'
              : info.kind === 'channel'
                ? `Message ${info.title}`
                : isRoom && !login
                  ? 'Log in to post'
                  : `Message ${info.title}`
          }
          mentionNames={isGroup ? mentionNames : undefined}
        />
      )}

      <AutoReplyDialog channel={autoOpen ? (info.channel ?? null) : null} onOpenChange={setAutoOpen} />
      <ShareChannelDialog channel={shareOpen ? (info.channel ?? null) : null} onOpenChange={setShareOpen} />
      <RenameChannelDialog channel={renameOpen ? (info.channel ?? null) : null} onOpenChange={setRenameOpen} />
      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === 'remove' ? `Remove ${info.title}?` : 'Clear history?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'remove'
                ? 'The channel is removed from the radio. You can re-join later with its name or link. Saved messages stay on this computer.'
                : 'Messages in this conversation are deleted from this computer. This cannot be undone.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void (confirm === 'remove' ? removeChannel() : clearHistory())}
            >
              {confirm === 'remove' ? 'Remove' : 'Clear'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** How far below the top of the scrolled view an element is. */
const offsetIn = (view: HTMLElement, el: HTMLElement) => el.getBoundingClientRect().top - view.getBoundingClientRect().top

function BlockedBar({ entry }: { entry: BlockedNode }) {
  return (
    <div className="flex items-center gap-3 border-b bg-muted px-4 py-2">
      <Ban className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 text-sm text-muted-foreground">Blocked. New messages from it are ignored.</span>
      <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => unblock(blockId(entry))}>
        Unblock
      </Button>
    </div>
  )
}
