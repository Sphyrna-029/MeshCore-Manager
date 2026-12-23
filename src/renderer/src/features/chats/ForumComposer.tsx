import { useEffect, useState } from 'react'
import { Plus, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { StoredMessage } from '@/lib/db'
import { errorText, sendMessage } from '@/lib/session'
import { cn } from '@/lib/utils'
import { FORUM_TEXT_MAX, FORUM_TITLE_MAX, parsePostReply, replyRequest, textBytes, topicRequest, topicTextMax, type ForumPlace } from '@/lib/webpage'

/** How long to wait for the room's answer to a post, once it has confirmed the message. */
const NO_ANSWER_MS = 30_000

interface Props {
  convKey: string
  place: ForumPlace
  /** Connected and logged in: posts can be sent. */
  canSend: boolean
  /** The room's recent messages, where its answer to a post comes. */
  messages: StoredMessage[]
  /** The room took the post: the page it is on. */
  onPosted: (path: string) => void
}

/**
 * Posting to a room's forum: a reply box under a topic, and a form for a new topic under the list. A post goes to the
 * room as one message, `POST …`, and the room answers with the page it is on, or why it didn't take it.
 */
export function ForumComposer({ convKey, place, canSend, messages, onPosted }: Props) {
  const [opened, setOpened] = useState(false)
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  /** The post on its way: what was sent, and when. */
  const [pending, setPending] = useState<{ request: string; at: number } | null>(null)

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
        setOpened(false)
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
  }, [messages, pending, onPosted])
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

  const counter = (bytes: number, max: number) => (
    <span className={cn('shrink-0 text-xs tabular-nums text-muted-foreground', bytes > max && 'text-destructive')}>
      {bytes}/{max}
    </span>
  )
  const why = canSend ? undefined : 'Connect and log in to post'

  if (!isTopic && !opened) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
        <Button size="sm" className="gap-1.5" disabled={!canSend} title={why} onClick={() => setOpened(true)}>
          <Plus className="size-4" /> New topic
        </Button>
        <span className="text-xs text-muted-foreground">Posts go to the room from anywhere you can log in from.</span>
      </div>
    )
  }

  return (
    <form
      className="shrink-0 space-y-2 border-t px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault()
        void post()
      }}
    >
      {!isTopic && (
        <div className="flex items-center gap-2">
          <Input aria-label="Title" placeholder="Title" value={title} autoFocus maxLength={80} onChange={(e) => setTitle(e.target.value)} disabled={!!pending} />
          {counter(titleBytes, FORUM_TITLE_MAX)}
        </div>
      )}
      <div className="flex items-end gap-2">
        <textarea
          aria-label={isTopic ? 'Reply' : 'Text'}
          placeholder={isTopic ? 'Reply to this topic…' : 'What it is about (optional)'}
          value={text}
          rows={2}
          disabled={!!pending}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void post()
            }
          }}
          className="min-h-9 flex-1 resize-none rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        <div className="flex flex-col items-end gap-1">
          {counter(textBytesNow, textMax)}
          <div className="flex gap-1.5">
            {!isTopic && (
              <Button type="button" size="sm" variant="ghost" disabled={!!pending} onClick={() => setOpened(false)}>
                Cancel
              </Button>
            )}
            <Button type="submit" size="sm" className="gap-1.5" disabled={!ready} title={why}>
              <Send className="size-3.5" /> {pending ? 'Posting…' : 'Post'}
            </Button>
          </div>
        </div>
      </div>
    </form>
  )
}
