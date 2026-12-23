import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Check, CheckCheck, Clock, Loader2, Mail, Plus, Reply } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { StoredMessage } from '@/lib/db'
import { relativeTime } from '@/lib/format'
import { collectMail, MAIL_KEY_HEX, MAIL_MAX_AGE_SECS, MAIL_TEXT_MAX, mailRequest, mailTextBytes, type MailItem, type SentStatus } from '@/lib/mail'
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
}

/**
 * A web room's mailbox: messages for you that the room kept until you logged in, and the ones you left for others,
 * with what became of them. It is all worked out from the room's messages here, so it costs no airtime to look at.
 */
export function MailView({ convKey, contact, messages, canSend, mayLeave }: Props) {
  const roomKey = toHex(contact.publicKey)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const items = useMemo(() => collectMail(messages, roomKey, Math.floor(now / 1000)), [messages, roomKey, now])

  // What's new since the view was last open stays marked while it's open.
  const [seenBefore] = useState(() => useMailSeen.getState().rooms[convKey] ?? 0)
  useEffect(() => {
    const latest = Math.max(0, ...items.map((i) => (i.kind === 'in' ? i.got : 0)))
    if (latest) markMailSeen(convKey, latest)
  }, [items, convKey])

  const [writing, setWriting] = useState<{ to?: { key: string; label: string } } | null>(null)
  const noMailbox = items.some((i) => i.kind === 'out' && i.status.kind === 'refused' && i.status.why === 'NO_MAILBOX')
  const why = !canSend ? 'Connect and log in to leave mail' : !mayLeave ? 'Log in with the room password to leave mail' : undefined

  async function leave(to: string, text: string) {
    try {
      await sendMessage(convKey, mailRequest(to, text))
    } catch (e) {
      toast.error('Could not send the message', { description: errorText(e) })
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-5 py-5">
          <h1 className="text-2xl font-semibold tracking-tight">Mail</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Leave a message here for someone who isn't around. The room gives it to them the next time they log in, and tells
            you when it has.
          </p>
          {noMailbox && (
            <p className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
              This room's firmware has no mailbox, so it didn't keep your message. Mail needs the newer room server firmware.
            </p>
          )}
          {items.length === 0 ? (
            <div className="mt-10 text-center">
              <Mail className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden />
              <p className="font-medium">No mail yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Messages people leave for you here show up once you log in.</p>
            </div>
          ) : (
            <ol className="mt-5 divide-y overflow-hidden rounded-xl border">
              {items.map((item) => (
                <MailRow
                  key={item.key}
                  item={item}
                  fresh={item.kind === 'in' && item.got > seenBefore}
                  onReply={item.kind === 'in' && canSend && mayLeave ? (label) => setWriting({ to: { key: item.from, label } }) : undefined}
                />
              ))}
            </ol>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
        <Button size="sm" className="gap-1.5" disabled={!!why} title={why} onClick={() => setWriting({})}>
          <Plus className="size-4" /> New message
        </Button>
        <span className="text-xs text-muted-foreground">{why ?? `The room keeps it until they log in, for ${DAYS} days at most.`}</span>
      </div>
      <WriteDialog
        open={!!writing}
        to={writing?.to}
        onOpenChange={(o) => !o && setWriting(null)}
        onSend={(to, text) => {
          setWriting(null)
          void leave(to, text)
        }}
      />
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

function MailRow({ item, fresh, onReply }: { item: MailItem; fresh: boolean; onReply?: (label: string) => void }) {
  const who = useKeyName(item.kind === 'in' ? item.from : item.to)
  const name = (
    <span className={cn('truncate font-semibold', !who.known && 'font-mono font-normal text-muted-foreground')} title={who.known ? undefined : 'Not in your contacts: the start of their key'}>
      {who.name}
    </span>
  )
  return (
    <li className={cn('flex gap-3 px-4 py-3', fresh && 'bg-primary/5')}>
      <Avatar name={who.name} seed={who.seed} type={AdvType.Chat} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-sm">
          {item.kind === 'out' && <span className="shrink-0 text-muted-foreground">To</span>}
          {name}
          <span className="shrink-0 text-xs text-muted-foreground" title={new Date(item.at).toLocaleString()}>
            {item.kind === 'in' ? `${item.left ? 'left' : 'came'} ${relativeTime(item.at)}` : relativeTime(item.at)}
          </span>
          {fresh && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="New" />}
          {onReply && (
            <Button size="sm" variant="ghost" className="ml-auto h-7 gap-1 px-2 text-xs" onClick={() => onReply(who.name)}>
              <Reply className="size-3.5" /> Reply
            </Button>
          )}
        </div>
        <p className="mt-0.5 leading-relaxed break-words whitespace-pre-wrap">{item.text}</p>
        {item.kind === 'out' && <SentLine status={item.status} name={who.name} />}
      </div>
    </li>
  )
}

function SentLine({ status, name }: { status: SentStatus; name: string }) {
  const bad = 'text-destructive'
  const [Icon, text, cls] = ((): [typeof Clock, string, string?] => {
    switch (status.kind) {
      case 'sending':
        return [Loader2, 'Sending to the room…', 'animate-spin']
      case 'unknown':
        return [Check, 'The room has it']
      case 'waiting':
        return [Clock, `Waiting for ${name === 'You' ? 'you' : name} to log in`]
      case 'delivered':
        return [CheckCheck, `Delivered ${relativeTime(status.at)}`]
      case 'failed':
        return [AlertCircle, "The room didn't confirm it. It may be out of range: try again later."]
      case 'refused':
        return [AlertCircle, status.why === 'NO_MAILBOX' ? "Not left: this room has no mailbox" : `Not left: ${status.why}`]
      case 'expired':
        return [AlertCircle, `Not picked up in ${DAYS} days, so the room let it go`]
    }
  })()
  const failed = status.kind === 'failed' || status.kind === 'refused' || status.kind === 'expired'
  return (
    <p className={cn('mt-1 flex items-center gap-1.5 text-xs text-muted-foreground', failed && bad, status.kind === 'delivered' && 'text-primary')}>
      <Icon className={cn('size-3.5 shrink-0', status.kind === 'sending' && cls)} aria-hidden />
      {text}
    </p>
  )
}

/** Writing a message: to someone from your contacts, a key you paste, or the person you're replying to. */
function WriteDialog({
  open,
  to,
  onOpenChange,
  onSend,
}: {
  open: boolean
  to?: { key: string; label: string }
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
  const target = to ?? picked ?? (typedKey ? { key: typedKey, label: typedKey.slice(0, 8) } : null)
  const bytes = mailTextBytes(text)
  const ready = !!target && bytes > 0 && bytes <= MAIL_TEXT_MAX

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{to ? `Reply to ${to.label}` : 'New message'}</DialogTitle>
          <DialogDescription>
            The room keeps it until they log in, then gives it to them alone. It goes from here to the room as one message.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) onSend(target.key, text)
          }}
        >
          {!to && (
            <div className="space-y-1.5">
              <Label htmlFor="mail-to">To</Label>
              <Input
                id="mail-to"
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setPicked(null)
                }}
                placeholder="Search contacts, or paste their key"
              />
              {!typedKey && (
                <ul className="max-h-44 overflow-y-auto rounded-md border" role="listbox" aria-label="Contacts">
                  {people.map((p) => (
                    <li key={p.key}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={picked?.key === p.key}
                        className={cn('flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted', picked?.key === p.key && 'bg-muted')}
                        onClick={() => setPicked(p)}
                      >
                        <span className="truncate">{p.label}</span>
                        <span className="font-mono text-xs text-muted-foreground">{p.key.slice(0, 8)}</span>
                      </button>
                    </li>
                  ))}
                  {!people.length && <li className="px-3 py-2 text-sm text-muted-foreground">No contacts{query ? ' by that name' : ''}. Paste their key instead.</li>}
                </ul>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="mail-text">Message</Label>
              <span className={cn('text-xs tabular-nums text-muted-foreground', bytes > MAIL_TEXT_MAX && 'text-destructive')}>
                {bytes}/{MAIL_TEXT_MAX}
              </span>
            </div>
            <textarea
              id="mail-text"
              autoFocus={!!to}
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (ready) onSend(target.key, text)
                }
              }}
              className="w-full resize-none rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready}>
              {target ? `Leave it for ${target.label}` : 'Leave message'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
