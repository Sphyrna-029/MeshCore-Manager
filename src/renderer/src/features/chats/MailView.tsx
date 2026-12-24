import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import {
  AlertCircle,
  ArchiveRestore,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Forward,
  Hourglass,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  PenSquare,
  Reply,
  RotateCw,
  Search,
  Send,
  Star,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { EmojiButton, EmojiTextarea } from '@/components/EmojiField'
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
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { StoredMessage } from '@/lib/db'
import { formatClock, relativeTime } from '@/lib/format'
import {
  collectMail,
  inFolder,
  isUnread,
  MAIL_KEY_HEX,
  MAIL_MAX_AGE_SECS,
  MAIL_TEXT_MAX,
  mailRequest,
  mailTextBytes,
  mailTimeLeft,
  spanText,
  timeLeftText,
  type MailBox,
  type MailFolder,
  type MailItem,
  type SentStatus,
} from '@/lib/mail'
import { toHex } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import type { Contact } from '@/lib/meshcore/types'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import { flagMail, mailBoxOf, useMailBox } from '@/store/mailBox'
import { useMesh } from '@/store/mesh'
import { contactName, displayName, useNotes } from '@/store/notes'
import { useSettings } from '@/store/settings'

const DAYS = MAIL_MAX_AGE_SECS / 86400

interface Props {
  convKey: string
  contact: Contact
  messages: StoredMessage[]
  /** Connected and logged in. */
  canSend: boolean
  /** Logged in as a member or admin: guests and read-only logins can't leave mail. */
  mayLeave: boolean
  /** The room's admin turned mail off: it takes no new messages. */
  mailOff?: boolean
}

const FOLDERS: { id: MailFolder; label: string; icon: LucideIcon }[] = [
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'unread', label: 'Unread', icon: Mail },
  { id: 'starred', label: 'Starred', icon: Star },
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'outbox', label: 'Outbox', icon: Hourglass },
  { id: 'trash', label: 'Trash', icon: Trash2 },
]
const folderLabel = (f: MailFolder) => FOLDERS.find((x) => x.id === f)!.label

const EMPTY: Record<MailFolder, [string, string]> = {
  inbox: ['No mail yet', 'When someone leaves you a message at this room, it hands it over the next time you log in.'],
  unread: ["You're all caught up", 'Nothing unread.'],
  starred: ['Nothing starred', 'Star a message to find it here.'],
  sent: ['Nothing sent yet', "Leave a message for anyone, even if they're out of range right now."],
  outbox: ['Nothing waiting', 'What you leave waits here until its person logs in.'],
  trash: ['The trash is empty', 'Deleted mail stays here until you empty it.'],
}

/** The other person in a message: who left it, or who it's for. */
const personOf = (i: MailItem) => (i.kind === 'in' ? i.from : i.to)

/** Below this width, one column at a time; at it, a folder list; at the wider one, a reading pane too. */
const RAIL_PX = 640
const THREE_PANE_PX = 860

function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.getBoundingClientRect().width)
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return width
}

type Name = { name: string; known: boolean; seed: string }

/** Keys (their first 16 hex digits) as names: a contact's, yours, or the start of the key. */
function useNamer(): (prefix: string) => Name {
  const contacts = useMesh((s) => s.contacts)
  const self = useMesh((s) => s.selfInfo)
  return useMemo(() => {
    const selfHex = self ? toHex(self.publicKey) : ''
    const keys = Object.keys(contacts)
    const cache = new Map<string, Name>()
    return (prefix: string) => {
      let n = cache.get(prefix)
      if (!n) {
        const key = keys.find((k) => k.startsWith(prefix))
        n =
          selfHex && selfHex.startsWith(prefix)
            ? { name: 'You', known: true, seed: selfHex }
            : key
              ? { name: displayName(key, contacts[key].name), known: true, seed: key }
              : { name: prefix.slice(0, 8), known: false, seed: prefix }
        cache.set(prefix, n)
      }
      return n
    }
  }, [contacts, self])
}

function listTime(ms: number, use24h: boolean) {
  const d = new Date(ms)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return formatClock(ms, use24h)
  if (now.getTime() - ms < 6 * 86_400_000) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

const fullDate = (ms: number, use24h: boolean) =>
  new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: !use24h })

/**
 * A web room's mailbox, laid out like email: folders, a list and a reading pane. It is all worked out here from the
 * room's messages, so it costs no airtime to look at, and read marks, stars and the trash stay on this device.
 */
export function MailView({ convKey, contact, messages, canSend, mayLeave, mailOff = false }: Props) {
  const roomKey = toHex(contact.publicKey)
  const use24h = useSettings((s) => s.use24h)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const items = useMemo(() => collectMail(messages, roomKey, Math.floor(now / 1000)), [messages, roomKey, now])
  const stored = useMailBox((s) => s.rooms[convKey])
  const box = useMemo(() => mailBoxOf(stored, convKey), [stored, convKey])
  const namer = useNamer()

  const root = useRef<HTMLDivElement>(null)
  const width = useWidth(root)
  const rail = width >= RAIL_PX
  const wide = width >= THREE_PANE_PX

  const [folder, setFolder] = useState<MailFolder>('inbox')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [compose, setCompose] = useState<{ text?: string } | null>(null)
  const [emptying, setEmptying] = useState(false)

  const counts = useMemo(() => {
    const c = {} as Record<MailFolder, number>
    for (const f of FOLDERS) c[f.id] = items.filter((i) => inFolder(i, f.id, box)).length
    return c
  }, [items, box])
  const q = query.trim().toLowerCase()
  const list = useMemo(
    () =>
      items.filter((i) => {
        if (!inFolder(i, folder, box)) return false
        if (!q) return true
        const p = personOf(i)
        return i.text.toLowerCase().includes(q) || namer(p).name.toLowerCase().includes(q) || p.startsWith(q)
      }),
    [items, folder, box, q, namer],
  )
  const current = (selected && items.find((i) => i.key === selected && !box.flags[i.key]?.gone)) || null
  /** Everything with the open message's person, oldest first, leaving out the trash unless that's what's open. */
  const thread = useMemo(() => {
    if (!current) return []
    const p = personOf(current)
    return items
      .filter((i) => personOf(i) === p && !box.flags[i.key]?.gone && (!box.flags[i.key]?.trashed || i.key === current.key))
      .sort((a, b) => a.at - b.at)
  }, [items, current, box])

  // Opening mail for you marks it read; only on opening, so "Mark unread" sticks while it stays open.
  useEffect(() => {
    const it = selected ? items.find((i) => i.key === selected) : undefined
    if (it && isUnread(it, box)) flagMail(convKey, [it.key], { read: true })
  }, [selected]) // eslint-disable-line react-hooks/exhaustive-deps

  const noMailbox = items.some((i) => i.kind === 'out' && i.status.kind === 'refused' && i.status.why === 'NO_MAILBOX')
  const why = mailOff
    ? 'Mail is off in this room'
    : !canSend
      ? 'Connect and log in to leave mail'
      : !mayLeave
        ? 'Log in with the room password to leave mail'
        : undefined

  async function leave(to: string, text: string) {
    try {
      await sendMessage(convKey, mailRequest(to, text))
    } catch (e) {
      toast.error('Could not send the message', { description: errorText(e) })
    }
  }

  function openFolder(f: MailFolder) {
    setFolder(f)
    setSelected(null)
  }

  /** After the open message leaves the list, nothing is open: opening the next would mark it read unasked. */
  function moveOn(keys: string[]) {
    if (selected && keys.includes(selected)) setSelected(null)
  }

  function trash(keys: string[]) {
    moveOn(keys)
    flagMail(convKey, keys, { trashed: Date.now() })
    toast('Moved to the trash', { action: { label: 'Undo', onClick: () => flagMail(convKey, keys, { trashed: undefined }) } })
  }
  function restore(keys: string[]) {
    moveOn(keys)
    flagMail(convKey, keys, { trashed: undefined })
    toast('Moved out of the trash')
  }
  function deleteForever(keys: string[]) {
    moveOn(keys)
    flagMail(convKey, keys, { gone: true })
  }
  function toggleRead(item: MailItem) {
    if (isUnread(item, box)) return flagMail(convKey, [item.key], { read: true })
    flagMail(convKey, [item.key], { read: false })
    if (!wide) setSelected(null)
  }
  function toggleStar(item: MailItem) {
    flagMail(convKey, [item.key], { star: box.flags[item.key]?.star ? undefined : true })
  }
  function retry(item: MailItem & { kind: 'out' }) {
    // The new copy takes its place.
    flagMail(convKey, [item.key], { gone: true })
    setSelected(null)
    setFolder('outbox')
    void leave(item.to, item.text)
  }

  const showList = wide || !current
  const showReader = wide || !!current

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <h1 className={cn('px-1 text-base font-semibold', !rail && current && 'hidden')}>Mail</h1>
        <div className={cn('relative min-w-0 flex-1', rail && 'ml-2 max-w-md')}>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              if (!wide) setSelected(null)
            }}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder={`Search ${folderLabel(folder).toLowerCase()}`}
            aria-label="Search mail"
            className="h-8 pr-8 pl-8"
          />
          {query && (
            <button type="button" aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={() => setQuery('')}>
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <Button size="sm" className="ml-auto h-8 shrink-0 gap-1.5" disabled={!!why} title={why} onClick={() => setCompose({})}>
          <PenSquare className="size-4" /> <span className={cn(!rail && 'sr-only')}>New message</span>
        </Button>
      </div>
      {(mailOff || noMailbox || why) && (
        <div className="shrink-0 space-y-1 border-b bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
          {mailOff && <p>Mail is off in this room. The room still hands over what it has, but takes no new messages.</p>}
          {noMailbox && <p className="text-destructive">This room's firmware has no mailbox, so it didn't keep your message. Mail needs the newer room server firmware.</p>}
          {why && !mailOff && <p>{why}. You can still read your mail.</p>}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {rail && (
          <nav aria-label="Mail folders" className="flex w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-2">
            {FOLDERS.map((f) => (
              <FolderButton key={f.id} folder={f} active={folder === f.id} count={folderCount(f.id, counts)} strong={f.id === 'inbox' || f.id === 'unread'} onClick={() => openFolder(f.id)} />
            ))}
            <p className="mt-auto px-2.5 pt-6 text-[11px] leading-snug text-muted-foreground">Read marks, stars and the trash are kept on this device only.</p>
          </nav>
        )}

        {showList && (
          <section aria-label={folderLabel(folder)} className={cn('flex min-h-0 min-w-0 flex-col', wide ? 'w-80 shrink-0 border-r' : 'flex-1')}>
            {!rail && (
              <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b px-3 py-2" role="tablist" aria-label="Mail folders">
                {FOLDERS.map((f) => {
                  const n = folderCount(f.id, counts)
                  return (
                    <button
                      key={f.id}
                      type="button"
                      role="tab"
                      aria-selected={folder === f.id}
                      onClick={() => openFolder(f.id)}
                      className={cn(
                        'flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors',
                        folder === f.id ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent',
                      )}
                    >
                      {f.label}
                      {n > 0 && <span className="tabular-nums opacity-80">{n}</span>}
                    </button>
                  )
                })}
              </div>
            )}
            <div className="flex h-10 shrink-0 items-center gap-2 border-b px-4">
              <h2 className="text-sm font-semibold">{folderLabel(folder)}</h2>
              <span className="text-xs text-muted-foreground tabular-nums">{q ? `${list.length} found` : list.length || ''}</span>
              <div className="ml-auto flex items-center">
                {(folder === 'inbox' || folder === 'unread') && counts.unread > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 px-2 text-xs"
                    onClick={() => flagMail(convKey, items.filter((i) => inFolder(i, 'unread', box)).map((i) => i.key), { read: true })}
                  >
                    <CheckCheck className="size-3.5" /> Mark all read
                  </Button>
                )}
                {folder === 'trash' && counts.trash > 0 && (
                  <Button size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs text-destructive hover:text-destructive" onClick={() => setEmptying(true)}>
                    <Trash2 className="size-3.5" /> Empty trash
                  </Button>
                )}
              </div>
            </div>
            {folder === 'outbox' && list.length > 0 && (
              <p className="shrink-0 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">The room keeps each message until its person logs in, for {DAYS} days at most.</p>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {list.length === 0 ? (
                <EmptyFolder folder={folder} query={q ? query.trim() : ''} canWrite={!why} onWrite={() => setCompose({})} />
              ) : (
                <ul className="divide-y">
                  {list.map((item) => (
                    <MessageRow
                      key={item.key}
                      item={item}
                      who={namer(personOf(item))}
                      unread={isUnread(item, box)}
                      starred={!!box.flags[item.key]?.star}
                      selected={wide && item.key === selected}
                      use24h={use24h}
                      onOpen={() => setSelected(item.key)}
                      onStar={() => toggleStar(item)}
                    />
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {showReader && (
          <section aria-label="Message" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {current ? (
              <Reader
                key={personOf(current)}
                item={current}
                box={box}
                thread={thread}
                namer={namer}
                use24h={use24h}
                why={why}
                backLabel={wide ? null : folderLabel(folder)}
                onBack={() => setSelected(null)}
                onSelect={setSelected}
                onStar={() => toggleStar(current)}
                onToggleRead={() => toggleRead(current)}
                onTrash={() => trash([current.key])}
                onRestore={() => restore([current.key])}
                onDelete={() => deleteForever([current.key])}
                onForward={() => {
                  const from = current.kind === 'in' ? namer(current.from).name : 'me'
                  setCompose({ text: `Fwd from ${from}: ${current.text}` })
                }}
                onRetry={() => current.kind === 'out' && retry(current)}
                onLeave={(text) => void leave(personOf(current), text)}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                <div className="mb-3 flex size-14 items-center justify-center rounded-full bg-muted">
                  <MailOpen className="size-6 text-muted-foreground" aria-hidden />
                </div>
                <p className="font-medium">{list.length ? 'Pick a message to read it' : 'Nothing to read here'}</p>
                <p className="mt-1 max-w-xs text-sm text-muted-foreground">
                  {counts.unread ? `${counts.unread} unread in your inbox.` : 'Nothing unread.'}
                  {counts.outbox ? ` ${counts.outbox} waiting in your outbox.` : ''}
                </p>
              </div>
            )}
          </section>
        )}
      </div>

      <WriteDialog
        open={!!compose}
        initialText={compose?.text}
        onOpenChange={(o) => !o && setCompose(null)}
        onSend={(to, text) => {
          setCompose(null)
          openFolder('outbox')
          void leave(to, text)
        }}
      />
      <AlertDialog open={emptying} onOpenChange={setEmptying}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Empty the trash?</AlertDialogTitle>
            <AlertDialogDescription>
              {counts.trash === 1 ? 'The message' : `All ${counts.trash} messages`} in the trash will be deleted from this device. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => deleteForever(items.filter((i) => inFolder(i, 'trash', box)).map((i) => i.key))}
            >
              Empty trash
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** The number by a folder: unread in the inbox, what's there for the outbox, starred and trash, nothing for sent. */
function folderCount(f: MailFolder, counts: Record<MailFolder, number>) {
  if (f === 'inbox') return counts.unread
  if (f === 'sent') return 0
  return counts[f]
}

function FolderButton({ folder, active, count, strong, onClick }: { folder: (typeof FOLDERS)[number]; active: boolean; count: number; strong: boolean; onClick: () => void }) {
  const Icon = folder.icon
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors',
        active ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="flex-1 text-left">{folder.label}</span>
      {count > 0 && <span className={cn('text-xs tabular-nums', strong ? 'font-semibold text-primary' : 'text-muted-foreground')}>{count}</span>}
    </button>
  )
}

function EmptyFolder({ folder, query, canWrite, onWrite }: { folder: MailFolder; query: string; canWrite: boolean; onWrite: () => void }) {
  const [title, text] = query ? [`Nothing matches “${query}”`, `in ${folderLabel(folder).toLowerCase()}.`] : EMPTY[folder]
  const Icon = FOLDERS.find((f) => f.id === folder)!.icon
  return (
    <div className="px-6 py-14 text-center">
      <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted">
        {query ? <Search className="size-5 text-muted-foreground" aria-hidden /> : <Icon className="size-5 text-muted-foreground" aria-hidden />}
      </div>
      <p className="font-medium">{title}</p>
      {text && <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{text}</p>}
      {!query && canWrite && (folder === 'inbox' || folder === 'sent' || folder === 'outbox') && (
        <Button variant="outline" size="sm" className="mt-4 gap-1.5" onClick={onWrite}>
          <PenSquare className="size-4" /> Write a message
        </Button>
      )}
    </div>
  )
}

function MessageRow({
  item,
  who,
  unread,
  starred,
  selected,
  use24h,
  onOpen,
  onStar,
}: {
  item: MailItem
  who: Name
  unread: boolean
  starred: boolean
  selected: boolean
  use24h: boolean
  onOpen: () => void
  onStar: () => void
}) {
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'flex w-full gap-3 px-4 py-3 text-left transition-colors',
          selected ? 'bg-accent' : 'hover:bg-accent/50',
          unread && !selected && 'bg-primary/[0.04]',
        )}
      >
        <span className="relative mt-0.5 shrink-0">
          {unread && <span className="absolute top-1/2 -left-3 size-2 -translate-y-1/2 rounded-full bg-primary" aria-label="Unread" />}
          <Avatar name={who.name} seed={who.seed} type={AdvType.Chat} size={36} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn('truncate text-sm', unread ? 'font-semibold text-foreground' : 'font-medium', !who.known && 'font-mono')}>
              {item.kind === 'out' ? `To ${who.name}` : who.name}
            </span>
            <span className={cn('ml-auto shrink-0 text-xs tabular-nums', unread ? 'font-medium text-primary' : 'text-muted-foreground')} title={new Date(item.at).toLocaleString()}>
              {listTime(item.at, use24h)}
            </span>
          </span>
          <span className={cn('mt-0.5 line-clamp-2 pr-6 text-sm break-words', unread ? 'text-foreground' : 'text-muted-foreground')}>{item.text}</span>
          {item.kind === 'out' && <StatusChip status={item.status} />}
        </span>
      </button>
      <button
        type="button"
        onClick={onStar}
        aria-label={starred ? 'Unstar' : 'Star'}
        aria-pressed={starred}
        title={starred ? 'Unstar' : 'Star'}
        className={cn(
          'absolute right-3 bottom-2.5 rounded p-1 transition-colors focus-visible:text-muted-foreground',
          starred ? 'text-amber-500' : 'text-transparent group-hover:text-muted-foreground hover:!text-foreground',
        )}
      >
        <Star className={cn('size-3.5', starred && 'fill-current')} />
      </button>
    </li>
  )
}

/** A sent message's status, small, for the list. */
function StatusChip({ status }: { status: SentStatus }) {
  const left = mailTimeLeft(status)
  if (left) {
    const soon = left.left < SOON_MS
    return (
      <span className={cn('mt-1 flex items-center gap-1 text-xs text-muted-foreground', soon && 'text-amber-600 dark:text-amber-400')} title={keptUntilText(left.until)}>
        <TimeLeftPie fraction={left.fraction} soon={soon} /> Waiting · {timeLeftText(left.left)}
      </span>
    )
  }
  const [Icon, , tone] = statusInfo(status, 'them')
  const label = { sending: 'Sending…', unknown: 'At the room', delivered: 'Delivered', failed: 'Not confirmed', refused: 'Not left', expired: 'Not picked up', waiting: '' }[status.kind]
  return (
    <span className={cn('mt-1 flex items-center gap-1 text-xs text-muted-foreground', tone === 'bad' && 'text-destructive', tone === 'ok' && 'text-primary')}>
      <Icon className={cn('size-3.5', status.kind === 'sending' && 'animate-spin')} aria-hidden /> {label}
    </span>
  )
}

function Reader({
  item,
  box,
  thread,
  namer,
  use24h,
  why,
  backLabel,
  onBack,
  onSelect,
  onStar,
  onToggleRead,
  onTrash,
  onRestore,
  onDelete,
  onForward,
  onRetry,
  onLeave,
}: {
  item: MailItem
  box: MailBox
  thread: MailItem[]
  namer: (prefix: string) => Name
  use24h: boolean
  why?: string
  /** In one column, the folder the back button goes to. */
  backLabel: string | null
  onBack: () => void
  onSelect: (key: string) => void
  onStar: () => void
  onToggleRead: () => void
  onTrash: () => void
  onRestore: () => void
  onDelete: () => void
  onForward: () => void
  onRetry: () => void
  onLeave: (text: string) => void
}) {
  const person = namer(personOf(item))
  const me = useMesh((s) => (s.selfInfo ? toHex(s.selfInfo.publicKey) : ''))
  const sender = item.kind === 'in' ? person : { name: 'You', known: true, seed: me }
  const flags = box.flags[item.key] ?? {}
  const trashed = !!flags.trashed
  const unread = isUnread(item, box)
  const replyBox = useRef<HTMLTextAreaElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [item.key])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b px-2" role="toolbar" aria-label="Message actions">
        {backLabel && (
          <Button size="sm" variant="ghost" className="mr-1 h-8 gap-1.5 px-2" onClick={onBack}>
            <ArrowLeft className="size-4" /> {backLabel}
          </Button>
        )}
        {trashed ? (
          <>
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2" onClick={onRestore}>
              <ArchiveRestore className="size-4" /> Move back
            </Button>
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-destructive hover:text-destructive" onClick={onDelete}>
              <Trash2 className="size-4" /> Delete forever
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2" disabled={!!why} title={why} onClick={() => replyBox.current?.focus()}>
              <Reply className="size-4" /> <span className={cn(backLabel && 'sr-only')}>Reply</span>
            </Button>
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 px-2" disabled={!!why} title={why} onClick={onForward}>
              <Forward className="size-4" /> <span className={cn(backLabel && 'sr-only')}>Forward</span>
            </Button>
            <div className="ml-auto flex items-center gap-0.5">
              <IconAction label={flags.star ? 'Unstar' : 'Star'} pressed={!!flags.star} onClick={onStar}>
                <Star className={cn('size-4', flags.star && 'fill-amber-500 text-amber-500')} />
              </IconAction>
              {item.kind === 'in' && (
                <IconAction label={unread ? 'Mark read' : 'Mark unread'} onClick={onToggleRead}>
                  {unread ? <MailOpen className="size-4" /> : <Mail className="size-4" />}
                </IconAction>
              )}
              <IconAction label="Delete" onClick={onTrash}>
                <Trash2 className="size-4" />
              </IconAction>
            </div>
          </>
        )}
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <article className="mx-auto max-w-2xl px-6 py-6">
          {trashed && <p className="mb-5 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">In the trash. Move it back to keep it.</p>}
          <header className="flex items-start gap-3">
            <Avatar name={sender.name} seed={sender.seed} type={AdvType.Chat} size={44} />
            <div className="min-w-0 flex-1">
              <div className={cn('truncate font-semibold', !sender.known && 'font-mono font-normal')}>{sender.name}</div>
              <div className="truncate text-sm text-muted-foreground">
                {item.kind === 'in' ? (
                  <>
                    to you · <span className="font-mono text-xs">{item.from}</span>
                  </>
                ) : (
                  <>
                    to <span className={cn(!person.known && 'font-mono')}>{person.name}</span> · <span className="font-mono text-xs">{item.to}</span>
                  </>
                )}
              </div>
            </div>
            <div className="shrink-0 text-right text-xs text-muted-foreground" title={new Date(item.at).toLocaleString()}>
              <div>{fullDate(item.at, use24h)}</div>
              <div>{relativeTime(item.at)}</div>
            </div>
          </header>

          <p className="mt-6 text-[15px] leading-relaxed whitespace-pre-wrap break-words select-text">{item.text}</p>

          {item.kind === 'in' ? (
            <p className="mt-6 flex items-start gap-1.5 text-xs text-muted-foreground">
              <Clock className="mt-px size-3.5 shrink-0" aria-hidden />
              {inTimes(item, use24h)}
            </p>
          ) : (
            <StatusPanel status={item.status} name={person.name} leftAt={item.at} use24h={use24h} canRetry={!why} onRetry={onRetry} />
          )}

          {thread.length > 1 && (
            <section className="mt-8">
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                With {person.name} · {thread.length} messages
              </h3>
              <ol className="divide-y overflow-hidden rounded-lg border">
                {thread.map((t) => {
                  const from = t.kind === 'in' ? person : { name: 'You', seed: me }
                  return (
                    <li key={t.key}>
                      <button
                        type="button"
                        onClick={() => onSelect(t.key)}
                        aria-current={t.key === item.key ? 'true' : undefined}
                        className={cn('flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors', t.key === item.key ? 'bg-accent' : 'hover:bg-accent/50')}
                      >
                        <Avatar name={from.name} seed={from.seed} type={AdvType.Chat} size={20} />
                        <span className={cn('min-w-0 flex-1 truncate', isUnread(t, box) && 'font-semibold')}>{t.text}</span>
                        {t.kind === 'out' && <StatusIcon status={t.status} />}
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{listTime(t.at, use24h)}</span>
                      </button>
                    </li>
                  )
                })}
              </ol>
            </section>
          )}
        </article>
      </div>

      {!trashed && <ReplyBox ref={replyBox} name={person.name} self={person.name === 'You'} kind={item.kind} why={why} onLeave={onLeave} />}
    </div>
  )
}

function IconAction({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button size="icon" variant="ghost" className="size-8" aria-label={label} aria-pressed={pressed} title={label} onClick={onClick}>
      {children}
    </Button>
  )
}

/** When mail for you was left at the room and when it reached you, which can be days apart. */
function inTimes(item: MailItem & { kind: 'in' }, use24h: boolean) {
  if (!item.left) return `Reached you ${fullDate(item.got, use24h)}. The room's clock was off, so when it was left isn't known.`
  const gap = item.got - item.at
  if (gap < 2 * 60_000) return `Left at the room and handed to you ${fullDate(item.at, use24h)}.`
  return `Left at the room ${fullDate(item.at, use24h)}. It reached you ${spanText(gap)} later, when you logged in.`
}

/** What became of a message you left, with what you can do about it. */
function StatusPanel({
  status,
  name,
  leftAt,
  use24h,
  canRetry,
  onRetry,
}: {
  status: SentStatus
  name: string
  leftAt: number
  use24h: boolean
  canRetry: boolean
  onRetry: () => void
}) {
  const left = mailTimeLeft(status)
  const soon = !!left && left.left < SOON_MS
  const [Icon, , tone] = statusInfo(status, name)
  let title: string
  let detail: string | null = null
  let retry: string | null = null
  switch (status.kind) {
    case 'sending':
      title = 'Sending to the room…'
      break
    case 'unknown':
      title = 'The room has it'
      detail = "Its answer didn't reach you, so there's no countdown."
      break
    case 'waiting':
      title = `Waiting for ${name} to log in`
      detail = `The room lets it go ${fullDate(left!.until, use24h)}, or sooner if its mailbox fills up.`
      break
    case 'delivered': {
      title = `Delivered to ${name}`
      const gap = status.at - leftAt
      detail = `${fullDate(status.at, use24h)}${gap >= 60_000 ? `, ${spanText(gap)} after you left it` : ', right away'}.`
      break
    }
    case 'failed':
      title = "The room didn't confirm it"
      detail = 'It may be out of range. Try again when you have a better signal.'
      retry = 'Try again'
      break
    case 'refused':
      title = status.why === 'NO_MAILBOX' ? 'Not left: this room has no mailbox' : `Not left: ${status.why}`
      retry = status.why === 'NO_MAILBOX' ? null : 'Try again'
      break
    case 'expired':
      title = `Not picked up in ${DAYS} days`
      detail = `${name} didn't log in in time, so the room let it go.`
      retry = 'Leave it again'
      break
  }
  return (
    <div
      className={cn(
        'mt-6 rounded-lg border p-3.5',
        tone === 'bad' && 'border-destructive/40 bg-destructive/5',
        tone === 'ok' && 'border-primary/30 bg-primary/5',
        tone === 'wait' && 'bg-muted/40',
      )}
    >
      <div className={cn('flex items-center gap-2 text-sm font-medium', tone === 'bad' && 'text-destructive', tone === 'ok' && 'text-primary')}>
        {left ? <TimeLeftPie fraction={left.fraction} soon={soon} className={cn('size-4', !soon && 'text-primary')} /> : <Icon className={cn('size-4 shrink-0', status.kind === 'sending' && 'animate-spin')} aria-hidden />}
        <span className="min-w-0 flex-1">{title}</span>
        {left && <span className={cn('shrink-0 text-xs tabular-nums', soon ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>{timeLeftText(left.left)}</span>}
      </div>
      {left && (
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Time the room still keeps it" aria-valuenow={Math.round(left.fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className={cn('h-full rounded-full transition-[width]', soon ? 'bg-amber-500' : 'bg-primary')} style={{ width: `${left.fraction * 100}%` }} />
        </div>
      )}
      {detail && <p className="mt-2 text-xs text-muted-foreground">{detail}</p>}
      {retry && (
        <Button size="sm" variant="outline" className="mt-3 gap-1.5" disabled={!canRetry} onClick={onRetry}>
          <RotateCw className="size-3.5" /> {retry}
        </Button>
      )}
    </div>
  )
}

function ReplyBox({
  ref,
  name,
  self,
  kind,
  why,
  onLeave,
}: {
  ref: RefObject<HTMLTextAreaElement | null>
  name: string
  self: boolean
  kind: MailItem['kind']
  why?: string
  onLeave: (text: string) => void
}) {
  const [text, setText] = useState('')
  const bytes = mailTextBytes(text)
  const ready = !why && bytes > 0 && bytes <= MAIL_TEXT_MAX
  function submit() {
    if (!ready) return
    onLeave(text)
    setText('')
  }
  return (
    <form
      className="shrink-0 border-t bg-background px-3 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className={cn('mx-auto max-w-2xl rounded-xl border bg-background shadow-xs focus-within:ring-2 focus-within:ring-ring', !!why && 'opacity-70')}>
        <textarea
          ref={ref}
          aria-label={`Reply to ${name}`}
          placeholder={why ?? (kind === 'in' ? `Reply to ${name}…` : `Leave ${self ? 'yourself' : name} another message…`)}
          disabled={!!why}
          value={text}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
          className="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-sm outline-none disabled:cursor-not-allowed"
        />
        <div className="flex items-center gap-3 px-2 pb-2">
          <span className="hidden truncate pl-1 text-xs text-muted-foreground sm:inline">
            {self ? 'The room hands it over when you log in' : `${name} gets it the next time they log in`}
          </span>
          <span className="ml-auto flex items-center gap-1">
            <EmojiButton target={ref} disabled={!!why} />
            <Counter bytes={bytes} />
          </span>
          <Button type="submit" size="sm" className="gap-1.5" disabled={!ready} title={why}>
            <Send className="size-3.5" /> Send
          </Button>
        </div>
      </div>
    </form>
  )
}

/** Under a day left, the countdown turns amber. */
const SOON_MS = 24 * 3600_000

/** A pie that empties as the room's week for a message runs down, like a clock hand going round. */
function TimeLeftPie({ fraction, soon, className }: { fraction: number; soon: boolean; className?: string }) {
  // A circle drawn with a stroke as wide as its diameter fills as a pie; its dash is the part that's left.
  const r = 3.5
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 16 16" className={cn('size-3.5 shrink-0', soon && 'text-amber-600 dark:text-amber-400', className)} aria-hidden>
      <circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.45" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={2 * r}
        strokeDasharray={`${(fraction * c).toFixed(2)} ${c.toFixed(2)}`}
        transform="rotate(-90 8 8)"
      />
    </svg>
  )
}

function keptUntilText(until: number) {
  const when = new Date(until).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return `The room keeps it until ${when}, then lets it go. It may go sooner if the room's mailbox fills up.`
}

function statusInfo(status: SentStatus, name: string): [LucideIcon, string, 'ok' | 'bad' | 'wait'] {
  switch (status.kind) {
    case 'sending':
      return [Loader2, 'Sending to the room…', 'wait']
    case 'unknown':
      return [Check, 'The room has it', 'wait']
    case 'waiting':
      return [Clock, `Waiting for ${name} to log in`, 'wait']
    case 'delivered':
      return [CheckCheck, `Delivered ${relativeTime(status.at)}`, 'ok']
    case 'failed':
      return [AlertCircle, "The room didn't confirm it", 'bad']
    case 'refused':
      return [AlertCircle, status.why === 'NO_MAILBOX' ? 'Not left: this room has no mailbox' : `Not left: ${status.why}`, 'bad']
    case 'expired':
      return [AlertCircle, `Not picked up in ${DAYS} days`, 'bad']
  }
}

function StatusIcon({ status }: { status: SentStatus }) {
  const [Icon, text, tone] = statusInfo(status, 'them')
  const left = mailTimeLeft(status)
  if (left) {
    return (
      <span role="img" className="flex" aria-label={`${text}, ${timeLeftText(left.left)}`} title={`Waiting · ${timeLeftText(left.left)}`}>
        <TimeLeftPie fraction={left.fraction} soon={left.left < SOON_MS} className="text-muted-foreground" />
      </span>
    )
  }
  return (
    <Icon
      className={cn('size-3.5 shrink-0', tone === 'bad' && 'text-destructive', tone === 'ok' && 'text-primary', status.kind === 'sending' && 'animate-spin')}
      aria-label={text}
    />
  )
}

function Counter({ bytes }: { bytes: number }) {
  const left = MAIL_TEXT_MAX - bytes
  return (
    <span
      className={cn('ml-auto shrink-0 text-xs tabular-nums text-muted-foreground', left < 0 ? 'font-medium text-destructive' : left <= 15 && 'text-amber-600 dark:text-amber-400')}
      title={`${bytes} of ${MAIL_TEXT_MAX} bytes`}
    >
      {left < 0 ? `${-left} over` : `${left} left`}
    </span>
  )
}

/** Writing a message to anyone: one of your contacts, or a key you paste. */
function WriteDialog({
  open,
  initialText,
  onOpenChange,
  onSend,
}: {
  open: boolean
  /** A forwarded message's text, to start from. */
  initialText?: string
  onOpenChange: (o: boolean) => void
  onSend: (to: string, text: string) => void
}) {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<{ key: string; label: string } | null>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    if (open) {
      setQuery('')
      setPicked(null)
      setText(initialText ?? '')
    }
  }, [open, initialText])

  const typed = query.trim().toLowerCase()
  const typedKey = new RegExp(`^[0-9a-f]{${MAIL_KEY_HEX},64}$`).test(typed) ? typed : null
  const people = useMemo(() => {
    const q = query.trim().toLowerCase()
    return Object.entries(contacts)
      .filter(([, c]) => c.type === AdvType.Chat)
      .map(([hex, c]) => ({ key: hex, label: contactName(c, notes) }))
      .filter((p) => !q || p.label.toLowerCase().includes(q) || p.key.startsWith(q))
      .sort((a, b) => a.label.localeCompare(b.label))
      .slice(0, 50)
  }, [contacts, notes, query])
  const target = picked ?? (typedKey ? { key: typedKey, label: typedKey.slice(0, 8) } : null)
  const bytes = mailTextBytes(text)
  const ready = !!target && bytes > 0 && bytes <= MAIL_TEXT_MAX

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initialText ? 'Forward' : 'New message'}</DialogTitle>
          <DialogDescription>The room holds it until they log in, then hands it to them alone.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) onSend(target.key, text)
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="mail-to">To</Label>
            {picked ? (
              <div className="flex items-center gap-2 rounded-md border px-2 py-1.5">
                <Avatar name={picked.label} seed={picked.key} type={AdvType.Chat} size={24} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{picked.label}</span>
                <span className="font-mono text-xs text-muted-foreground">{picked.key.slice(0, 8)}</span>
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPicked(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <>
                <Input
                  id="mail-to"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search contacts, or paste their key"
                />
                {!typedKey && (
                  <ul className="max-h-48 overflow-y-auto rounded-md border" role="listbox" aria-label="Contacts">
                    {people.map((p) => (
                      <li key={p.key}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={false}
                          className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm hover:bg-muted"
                          onClick={() => setPicked(p)}
                        >
                          <Avatar name={p.label} seed={p.key} type={AdvType.Chat} size={24} />
                          <span className="min-w-0 flex-1 truncate">{p.label}</span>
                          <span className="font-mono text-xs text-muted-foreground">{p.key.slice(0, 8)}</span>
                        </button>
                      </li>
                    ))}
                    {!people.length && <li className="px-3 py-2 text-sm text-muted-foreground">No contacts{query ? ' by that name' : ''}. Paste their key instead.</li>}
                  </ul>
                )}
                {typedKey && <p className="text-xs text-muted-foreground">To the person whose key starts {typedKey.slice(0, 16)}.</p>}
              </>
            )}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="mail-text">Message</Label>
              <Counter bytes={bytes} />
            </div>
            <EmojiTextarea
              id="mail-text"
              autoFocus={!!picked}
              rows={3}
              value={text}
              placeholder="Keep it short: one message on the mesh"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (ready) onSend(target.key, text)
                }
              }}
              className="min-h-20 resize-none"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready} className="gap-1.5">
              <Send className="size-4" /> Leave message
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
