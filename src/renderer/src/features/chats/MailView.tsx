import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowLeft, Check, CheckCheck, ChevronRight, Clock, Loader2, Mail, PenSquare, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { EmojiButton, EmojiTextarea } from '@/components/EmojiField'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { StoredMessage } from '@/lib/db'
import { relativeTime } from '@/lib/format'
import {
  collectMail,
  MAIL_KEY_HEX,
  MAIL_MAX_AGE_SECS,
  MAIL_TEXT_MAX,
  mailRequest,
  mailTextBytes,
  mailThreads,
  mailTimeLeft,
  timeLeftText,
  type MailItem,
  type MailThread,
  type SentStatus,
} from '@/lib/mail'
import { toHex } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import type { Contact } from '@/lib/meshcore/types'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import { useMesh } from '@/store/mesh'
import { markMailSeen, useMailSeen } from '@/store/mailSeen'
import { contactName, displayName, useNotes } from '@/store/notes'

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

/**
 * A web room's mailbox, as conversations: for each person, what they left you and what you left them, with what became
 * of each. It is all worked out from the room's messages here, so it costs no airtime to look at.
 */
export function MailView({ convKey, contact, messages, canSend, mayLeave, mailOff = false }: Props) {
  const roomKey = toHex(contact.publicKey)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const items = useMemo(() => collectMail(messages, roomKey, Math.floor(now / 1000)), [messages, roomKey, now])
  const threads = useMemo(() => mailThreads(items), [items])

  // What's new since the view was last open stays marked while it's open.
  const [seenBefore] = useState(() => useMailSeen.getState().rooms[convKey] ?? 0)
  useEffect(() => {
    const latest = Math.max(0, ...items.map((i) => (i.kind === 'in' ? i.got : 0)))
    if (latest) markMailSeen(convKey, latest)
  }, [items, convKey])

  /** The person whose conversation is open, by their key's first 16 hex digits. */
  const [open, setOpen] = useState<string | null>(null)
  /** Conversations opened since the view was: what's new in them has been read. */
  const [read, setRead] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    if (open) setRead((r) => (r.has(open) ? r : new Set(r).add(open)))
  }, [open])
  const unreadIn = (t: MailThread) => (read.has(t.with) ? 0 : t.items.filter((i) => i.kind === 'in' && i.got > seenBefore).length)
  const [writing, setWriting] = useState(false)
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

  const notices = (
    <>
      {mailOff && (
        <p className="mt-4 rounded-lg border bg-muted px-3 py-2 text-sm text-muted-foreground">
          Mail is off in this room. The room still gives out what it has, but takes no new messages.
        </p>
      )}
      {noMailbox && (
        <p className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          This room's firmware has no mailbox, so it didn't keep your message. Mail needs the newer room server firmware.
        </p>
      )}
    </>
  )

  const dialog = (
    <WriteDialog
      open={writing}
      onOpenChange={setWriting}
      onSend={(to, text) => {
        setWriting(false)
        setOpen(to.slice(0, MAIL_KEY_HEX))
        void leave(to, text)
      }}
    />
  )

  if (open) {
    const thread = threads.find((t) => t.with === open)
    return (
      <>
        <Conversation
          person={open}
          thread={thread}
          seenBefore={seenBefore}
          why={why}
          notices={notices}
          onBack={() => setOpen(null)}
          onLeave={(text) => void leave(open, text)}
        />
        {dialog}
      </>
    )
  }

  const unreadTotal = threads.reduce((n, t) => n + unreadIn(t), 0)
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-5 py-6">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-semibold tracking-tight">Mail</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {threads.length
                  ? [`${threads.length} ${threads.length === 1 ? 'conversation' : 'conversations'}`, unreadTotal ? `${unreadTotal} new` : null].filter(Boolean).join(' · ')
                  : "Leave a message for someone who isn't around."}
              </p>
            </div>
            <Button className="shrink-0 gap-1.5" disabled={!!why} title={why} onClick={() => setWriting(true)}>
              <PenSquare className="size-4" /> New message
            </Button>
          </div>
          {notices}
          {why && !mailOff && <p className="mt-3 text-xs text-muted-foreground">{why}.</p>}

          {threads.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed px-6 py-12 text-center">
              <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted">
                <Mail className="size-5 text-muted-foreground" aria-hidden />
              </div>
              <p className="font-medium">No mail yet</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                Leave a message for anyone, even if they're out of range now. The room holds it and hands it over the next time they log in.
              </p>
              {!why && (
                <Button variant="outline" className="mt-4 gap-1.5" onClick={() => setWriting(true)}>
                  <PenSquare className="size-4" /> Write a message
                </Button>
              )}
            </div>
          ) : (
            <ul className="mt-6 divide-y overflow-hidden rounded-xl border bg-background shadow-xs">
              {threads.map((t) => (
                <ThreadRow key={t.with} thread={t} unread={unreadIn(t)} onOpen={() => setOpen(t.with)} />
              ))}
            </ul>
          )}
          <p className="mt-4 text-center text-xs text-muted-foreground">
            The room keeps each message until its person logs in, for {DAYS} days at most.
          </p>
        </div>
      </div>
      {dialog}
    </div>
  )
}

/** A key (the first 16 hex digits) as a name: a contact's, yours, or the start of the key. */
function useKeyName(prefix: string): { name: string; known: boolean; seed: string } {
  const contacts = useMesh((s) => s.contacts)
  const self = useMesh((s) => s.selfInfo)
  return useMemo(() => {
    if (self && toHex(self.publicKey).startsWith(prefix)) return { name: 'You', known: true, seed: toHex(self.publicKey) }
    const key = Object.keys(contacts).find((k) => k.startsWith(prefix))
    return key ? { name: displayName(key, contacts[key].name), known: true, seed: key } : { name: prefix.slice(0, 8), known: false, seed: prefix }
  }, [contacts, self, prefix])
}

function ThreadRow({ thread, unread, onOpen }: { thread: MailThread; unread: number; onOpen: () => void }) {
  const who = useKeyName(thread.with)
  const last = thread.latest
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn('flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-accent', unread > 0 && 'bg-primary/[0.04]')}>
        <Avatar name={who.name} seed={who.seed} type={AdvType.Chat} size={40} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn('truncate', unread ? 'font-semibold' : 'font-medium', !who.known && 'font-mono font-normal')}
              title={who.known ? undefined : 'Not in your contacts: the start of their key'}
            >
              {who.name}
            </span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground" title={new Date(last.at).toLocaleString()}>
              {relativeTime(last.at)}
            </span>
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            {last.kind === 'out' && <StatusIcon status={last.status} />}
            <span className={cn('truncate', unread > 0 && 'text-foreground')}>
              {last.kind === 'out' && 'You: '}
              {last.text}
            </span>
            {unread > 0 && (
              <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                {unread}
              </span>
            )}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    </li>
  )
}

/** One person's mail: what they left and what you left, as a conversation, and a box to leave them another. */
function Conversation({
  person,
  thread,
  seenBefore,
  why,
  notices,
  onBack,
  onLeave,
}: {
  person: string
  thread?: MailThread
  seenBefore: number
  why?: string
  notices: ReactNode
  onBack: () => void
  onLeave: (text: string) => void
}) {
  const who = useKeyName(person)
  const items = thread?.items ?? []
  const [text, setText] = useState('')
  const bytes = mailTextBytes(text)
  const ready = !why && bytes > 0 && bytes <= MAIL_TEXT_MAX
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items.length])
  function submit() {
    if (!ready) return
    onLeave(text)
    setText('')
  }
  const first = who.name === 'You' ? 'you' : who.name

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
        <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={onBack}>
          <ArrowLeft className="size-4" /> Mail
        </Button>
        <Avatar name={who.name} seed={who.seed} type={AdvType.Chat} size={28} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className={cn('truncate text-sm font-semibold', !who.known && 'font-mono font-normal')}>{who.name}</div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">{person}</div>
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-5 py-5">
          {notices}
          {items.length === 0 ? (
            <div className="mt-10 text-center">
              <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-muted">
                <Mail className="size-5 text-muted-foreground" aria-hidden />
              </div>
              <p className="font-medium">No mail with {first} yet</p>
              <p className="mt-1 text-sm text-muted-foreground">What you leave here waits at the room until they log in.</p>
            </div>
          ) : (
            <ol className="mt-2 space-y-4">
              {items.map((item) => (
                <Bubble key={item.key} item={item} name={first} fresh={item.kind === 'in' && item.got > seenBefore} />
              ))}
            </ol>
          )}
        </div>
      </div>
      <form
        className="shrink-0 border-t bg-background px-3 py-3"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className={cn('mx-auto max-w-3xl rounded-xl border bg-background shadow-xs focus-within:ring-2 focus-within:ring-ring', !!why && 'opacity-70')}>
          <textarea
            ref={box}
            aria-label={`Message for ${who.name}`}
            placeholder={why ?? `Leave a message for ${who.name}…`}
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
              {who.name === 'You' ? 'The room hands it over when you log in' : `${who.name} gets it the next time they log in`}
            </span>
            <span className="ml-auto flex items-center gap-1">
              <EmojiButton target={box} disabled={!!why} />
              <Counter bytes={bytes} />
            </span>
            <Button type="submit" size="sm" className="gap-1.5" disabled={!ready} title={why}>
              <Send className="size-3.5" /> Leave message
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

function Bubble({ item, name, fresh }: { item: MailItem; name: string; fresh: boolean }) {
  const mine = item.kind === 'out'
  return (
    <li className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3.5 py-2 leading-relaxed break-words whitespace-pre-wrap sm:max-w-[75%]',
          mine ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted',
          fresh && 'ring-1 ring-primary/50',
        )}
      >
        {item.text}
      </div>
      <div className={cn('mt-1 flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-muted-foreground', mine && 'justify-end')}>
        <span title={new Date(item.at).toLocaleString()}>
          {item.kind === 'in' ? `${item.left ? 'Left' : 'Came'} ${relativeTime(item.at)}` : `Left ${relativeTime(item.at)}`}
        </span>
        {fresh && <span className="font-medium text-primary">· New</span>}
        {item.kind === 'out' && (
          <>
            <span aria-hidden>·</span>
            <SentLine status={item.status} name={name} />
          </>
        )}
      </div>
    </li>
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

function statusInfo(status: SentStatus, name: string): [typeof Clock, string, 'ok' | 'bad' | 'wait'] {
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
      return [AlertCircle, "The room didn't confirm it. It may be out of range: try again later", 'bad']
    case 'refused':
      return [AlertCircle, status.why === 'NO_MAILBOX' ? 'Not left: this room has no mailbox' : `Not left: ${status.why}`, 'bad']
    case 'expired':
      return [AlertCircle, `Not picked up in ${DAYS} days, so the room let it go`, 'bad']
  }
}

function SentLine({ status, name }: { status: SentStatus; name: string }) {
  const [Icon, text, tone] = statusInfo(status, name)
  const left = mailTimeLeft(status)
  if (left) {
    const soon = left.left < SOON_MS
    return (
      <span className="flex items-center gap-1" title={keptUntilText(left.until)}>
        <TimeLeftPie fraction={left.fraction} soon={soon} />
        {text}
        <span aria-hidden>·</span>
        <span className={cn('tabular-nums', soon && 'font-medium text-amber-600 dark:text-amber-400')}>{timeLeftText(left.left)}</span>
      </span>
    )
  }
  return (
    <span className={cn('flex items-center gap-1', tone === 'bad' && 'text-destructive', tone === 'ok' && 'text-primary')}>
      <Icon className={cn('size-3.5 shrink-0', status.kind === 'sending' && 'animate-spin')} aria-hidden />
      {text}
    </span>
  )
}

function StatusIcon({ status }: { status: SentStatus }) {
  const [Icon, text, tone] = statusInfo(status, 'them')
  const left = mailTimeLeft(status)
  if (left) {
    return (
      <span role="img" className="flex" aria-label={`${text}, ${timeLeftText(left.left)}`} title={`Waiting · ${timeLeftText(left.left)}`}>
        <TimeLeftPie fraction={left.fraction} soon={left.left < SOON_MS} />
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

/** Writing a message to someone new: from your contacts, or a key you paste. */
function WriteDialog({ open, onOpenChange, onSend }: { open: boolean; onOpenChange: (o: boolean) => void; onSend: (to: string, text: string) => void }) {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<{ key: string; label: string } | null>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    if (open) {
      setQuery('')
      setPicked(null)
      setText('')
    }
  }, [open])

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
          <DialogTitle>New message</DialogTitle>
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
