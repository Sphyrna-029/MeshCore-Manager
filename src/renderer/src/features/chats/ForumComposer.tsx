import { useEffect, useRef, useState } from 'react'
import { Loader2, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/NodeIcon'
import { EmojiButton, EmojiInput, EmojiTextarea } from '@/components/EmojiField'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import type { StoredMessage } from '@/lib/db'
import { toHex } from '@/lib/meshcore/bytes'
import { AdvType } from '@/lib/meshcore/constants'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import { FORUM_TEXT_MAX, FORUM_TITLE_MAX, parsePostReply, replyRequest, textBytes, topicRequest, topicTextMax, type ForumPlace } from '@/lib/webpage'
import { useMesh } from '@/store/mesh'

/** How long to wait for the room's answer to a post, once it has confirmed the message. */
const NO_ANSWER_MS = 30_000

interface Props {
  convKey: string
  place: ForumPlace
  /** Connected and logged in: posts can be sent. */
  canSend: boolean
  /** Why posting isn't possible, when it isn't. */
  why?: string
  /** The room's recent messages, where its answer to a post comes. */
  messages: StoredMessage[]
  /** The room took the post: the page it is on. */
  onPosted: (path: string) => void
  /** The list of topics: the new topic form, opened from the forum's header. */
  newTopicOpen: boolean
  onNewTopicOpenChange: (open: boolean) => void
}

/**
 * Posting to a room's forum: a reply box under a topic, and a form for a new topic over the list. A post goes to the
 * room as one message, `POST …`, and the room answers with the page it is on, or why it didn't take it.
 */
export function ForumComposer({ convKey, place, canSend, why, messages, onPosted, newTopicOpen, onNewTopicOpenChange }: Props) {
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  /** The post on its way: what was sent, and when. */
  const [pending, setPending] = useState<{ request: string; at: number } | null>(null)
  const self = useMesh((s) => s.selfInfo)
  const replyBox = useRef<HTMLTextAreaElement>(null)

  const isTopic = place.kind === 'topic'
  const textMax = isTopic ? FORUM_TEXT_MAX : topicTextMax(title)
  const titleBytes = textBytes(title.trim())
  const textBytesNow = textBytes(text.replace(/\s+/g, ' ').trim())
  const tooLong = titleBytes > FORUM_TITLE_MAX || textBytesNow > textMax
  const ready = canSend && !pending && !tooLong && (isTopic ? textBytesNow > 0 : titleBytes > 0)

  // The room's answer, or its radio not confirming the message.
  useEffect(() => {
    if (!pending) return
    // A deletion's answer ("deleted") isn't ours; a refusal is, while a post is on its way.
    const answer = messages.findLast((m) => m.direction === 'in' && m.receivedAt >= pending.at && parsePostReply(m.text)?.kind !== 'deleted' && parsePostReply(m.text))
    const reply = answer && parsePostReply(answer.text)
    if (reply) {
      setPending(null)
      if (reply.kind === 'posted') {
        setTitle('')
        setText('')
        onNewTopicOpenChange(false)
        onPosted(reply.path)
      } else if (reply.kind === 'refused') {
        toast.error("The room didn't take the post", { description: reply.why.charAt(0).toUpperCase() + reply.why.slice(1) })
      }
      return
    }
    const sent = messages.findLast((m) => m.direction === 'out' && m.text === pending.request && m.receivedAt >= pending.at)
    if (sent?.status === 'failed') {
      setPending(null)
      toast.error('The room did not confirm the post', { description: 'It may be out of range. Try again in a while.' })
    }
  }, [messages, pending, onPosted, onNewTopicOpenChange])
  useEffect(() => {
    if (!pending) return
    const t = setTimeout(() => {
      setPending(null)
      toast.error('No answer from the room', { description: 'The post may still have gone in: load the forum again to see.' })
    }, NO_ANSWER_MS)
    return () => clearTimeout(t)
  }, [pending])

  async function post() {
    if (!ready) return
    const request = isTopic ? replyRequest(place.id, text) : topicRequest(title, text)
    const at = Date.now()
    setPending({ request: request.trim(), at })
    try {
      await sendMessage(convKey, request)
    } catch (e) {
      setPending(null)
      toast.error('Could not send the post', { description: errorText(e) })
    }
  }

  const blocked = why ?? (canSend ? undefined : 'Connect and log in to post')

  if (!isTopic) {
    return (
      <Dialog open={newTopicOpen} onOpenChange={(o) => !pending && onNewTopicOpenChange(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New topic</DialogTitle>
            <DialogDescription>Everyone who can read the forum can see it and reply. It goes to the room as one short message.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void post()
            }}
          >
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <Label htmlFor="topic-title">Title</Label>
                <Counter bytes={titleBytes} max={FORUM_TITLE_MAX} />
              </div>
              <EmojiInput
                id="topic-title"
                placeholder="What's it about?"
                value={title}
                autoFocus
                maxLength={80}
                onChange={(e) => setTitle(e.target.value)}
                disabled={!!pending}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <Label htmlFor="topic-text">
                  First post <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Counter bytes={textBytesNow} max={textMax} />
              </div>
              <EmojiTextarea
                id="topic-text"
                placeholder="Add a few words to get people talking"
                value={text}
                rows={3}
                disabled={!!pending}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void post()
                  }
                }}
                className="min-h-20 resize-none"
              />
              <p className="text-xs text-muted-foreground">Title and post share one message, so a longer title leaves less room for the post.</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={!!pending} onClick={() => onNewTopicOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!ready} title={blocked}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                {pending ? 'Posting…' : 'Post topic'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <form
      className="shrink-0 border-t bg-background px-3 py-3"
      onSubmit={(e) => {
        e.preventDefault()
        void post()
      }}
    >
      <div className="mx-auto flex max-w-4xl items-start gap-3">
        {self && (
          <span className="mt-1 hidden sm:block">
            <Avatar name={self.name || 'You'} seed={toHex(self.publicKey)} type={AdvType.Chat} size={32} />
          </span>
        )}
        <div className={cn('min-w-0 flex-1 rounded-xl border bg-background shadow-xs transition-shadow focus-within:ring-2 focus-within:ring-ring', !!blocked && 'opacity-70')}>
          <textarea
            ref={replyBox}
            aria-label="Reply"
            placeholder={blocked ?? 'Write a reply…'}
            value={text}
            rows={2}
            disabled={!!pending || !!blocked}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void post()
              }
            }}
            className="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-sm outline-none disabled:cursor-not-allowed"
          />
          <div className="flex items-center gap-3 px-2 pb-2">
            <span className="hidden truncate pl-1 text-xs text-muted-foreground sm:inline">
              {pending ? 'Sending to the room…' : 'Enter to post · Shift+Enter for a new line'}
            </span>
            <span className="ml-auto flex items-center gap-1">
              <EmojiButton target={replyBox} disabled={!!pending || !!blocked} />
              <Counter bytes={textBytesNow} max={textMax} />
            </span>
            <Button type="submit" size="sm" className="gap-1.5" disabled={!ready} title={blocked}>
              {pending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
              {pending ? 'Posting…' : 'Reply'}
            </Button>
          </div>
        </div>
      </div>
    </form>
  )
}

/** Bytes used of what a post may hold: messages are short on a mesh. */
function Counter({ bytes, max }: { bytes: number; max: number }) {
  const left = max - bytes
  return (
    <span
      className={cn('shrink-0 text-xs tabular-nums text-muted-foreground', left < 0 ? 'font-medium text-destructive' : left <= 15 && 'text-amber-600 dark:text-amber-400')}
      title={`${bytes} of ${max} bytes`}
    >
      {left < 0 ? `${-left} over` : `${left} left`}
    </span>
  )
}
