import { memo, type ReactNode } from 'react'
import { Check, CheckCheck, CircleAlert, Clock, Repeat2, Reply } from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { db, type StoredMessage } from '@/lib/db'
import { extractMedia, findUrls, isMediaOnly } from '@/lib/media'
import { formatClock } from '@/lib/format'
import { hopLabel } from '@/lib/meshcore/path'
import { resend, errorText } from '@/lib/session'
import { messageHasRoute, messageRoute, showRoute } from '@/store/route'
import { useSettings } from '@/store/settings'
import { useSenderName } from '@/store/notes'
import { blockAuthor, blockSender } from '@/store/blocks'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'
import { MediaEmbed } from '../media/MediaEmbed'

const MENTION_RE = /@\[([^\]]{1,32})\]/g

/** Linkify URLs and highlight @[name] mentions. */
export function RichText({ text, selfName, highlight }: { text: string; selfName?: string; highlight?: string }) {
  const parts: ReactNode[] = []
  const tokens: Array<{ index: number; length: number; node: ReactNode }> = []
  for (const { url, index } of findUrls(text)) {
    tokens.push({
      index,
      length: url.length,
      node: (
        <a
          key={`u${index}`}
          href={url}
          onClick={(e) => {
            e.preventDefault()
            window.meshcore.app.openExternal(url)
          }}
          className="break-all underline underline-offset-2"
        >
          {url}
        </a>
      ),
    })
  }
  for (const m of text.matchAll(MENTION_RE)) {
    const index = m.index ?? 0
    if (tokens.some((t) => index >= t.index && index < t.index + t.length)) continue
    const isMe = m[1] === selfName
    tokens.push({
      index,
      length: m[0].length,
      node: (
        <span key={`m${index}`} className={cn('rounded px-0.5 font-medium', isMe ? 'bg-mention/20 text-mention' : 'opacity-90')}>
          @{m[1]}
        </span>
      ),
    })
  }
  tokens.sort((a, b) => a.index - b.index)
  let pos = 0
  for (const t of tokens) {
    if (t.index > pos) parts.push(mark(text.slice(pos, t.index), highlight, pos))
    parts.push(t.node)
    pos = t.index + t.length
  }
  if (pos < text.length) parts.push(mark(text.slice(pos), highlight, pos))
  return <>{parts}</>
}

function mark(s: string, needle: string | undefined, key: number): ReactNode {
  if (!needle) return s
  const i = s.toLowerCase().indexOf(needle.toLowerCase())
  if (i === -1) return s
  return (
    <span key={`h${key}`}>
      {s.slice(0, i)}
      <mark className="rounded-sm bg-warning/30 text-inherit">{s.slice(i, i + needle.length)}</mark>
      {s.slice(i + needle.length)}
    </span>
  )
}

interface Props {
  m: StoredMessage
  showName: boolean
  isGroup: boolean
  isPublic: boolean
  selfName?: string
  highlight?: string
}

export const MessageBubble = memo(function MessageBubble({ m, showName, isGroup, isPublic, selfName, highlight }: Props) {
  const use24h = useSettings((s) => s.use24h)
  const showSignal = useSettings((s) => s.showSignal)
  const out = m.direction === 'out'
  const sender = useSenderName(isGroup && !out ? m.senderName : undefined)
  const quoted = useSenderName(m.replyTo?.sender)
  const canReply = isGroup && !out && !!m.senderName
  const media = extractMedia(m.text)
  const mediaOnly = isMediaOnly(m.text)

  const copy = () => {
    void navigator.clipboard.writeText(m.text)
    toast.success('Copied')
  }
  const reply = () => {
    if (m.senderName) useUi.getState().set({ replyTo: { convKey: m.convKey, id: m.id, sender: m.senderName, text: m.text } })
  }
  // Room posts name their author by key prefix; channel messages only by name.
  const block = () => {
    if (!m.senderName) return
    if (m.senderKey) blockAuthor(m.senderKey, m.senderName)
    else blockSender(m.senderName)
  }
  const routable = messageHasRoute(m)
  const showOnMap = () => {
    const view = messageRoute(m)
    if (view) showRoute(view)
  }
  const explainNoRoute = () =>
    toast('No route recorded for this message', {
      description:
        m.pathLen === 0xff
          ? "It came along a stored route, which the packet doesn't record, and your radio has no stored route to this contact."
          : 'Routes are saved for messages that arrive while the app is connected. This one arrived earlier, or while the app was closed.',
    })

  // Time, route and signal. On a coloured bubble they take the bubble's text colour.
  const onBubble = !mediaOnly
  const cornerMeta = onBubble && media.length === 0
  const hops = !out && showSignal && m.pathLen !== undefined ? (m.pathLen === 0xff ? 'direct' : hopLabel(m.pathLen)) : null
  const meta = (
    <span
      className={cn(
        'inline-flex items-center gap-2 text-[11px] leading-none whitespace-nowrap',
        out && onBubble ? 'text-bubble-out-foreground/85' : 'text-muted-foreground',
      )}
    >
      {hops && (
        <button
          className={cn('underline-offset-2 hover:text-foreground', routable && 'underline decoration-dotted')}
          onClick={routable ? showOnMap : explainNoRoute}
          title={routable ? 'Show route on map' : 'No route recorded'}
        >
          {hops}
        </button>
      )}
      {!out && showSignal && m.snr !== undefined && <span>SNR {m.snr.toFixed(1)}</span>}
      <Tooltip>
        <TooltipTrigger className="cursor-default">{formatClock(m.receivedAt, use24h)}</TooltipTrigger>
        <TooltipContent>
          {out ? 'Sent' : 'Received'} {new Date(m.receivedAt).toLocaleString()}
          {!out && <br />}
          {!out && `Sender clock ${new Date(m.senderTimestamp * 1000).toLocaleString()}`}
        </TooltipContent>
      </Tooltip>
      {out && <Status m={m} onRelays={routable ? showOnMap : undefined} />}
    </span>
  )

  return (
    <div
      id={m.id !== undefined ? `msg-${m.id}` : undefined}
      className={cn('group flex px-4 transition-colors duration-200', out ? 'justify-end' : 'justify-start', showName ? 'mt-3' : 'mt-0.5')}
    >
      <div className={cn('flex max-w-[min(85%,560px)] flex-col md:max-w-[min(72%,560px)]', out ? 'items-end' : 'items-start')}>
        {showName && isGroup && !out && (
          <span
            className="mb-0.5 px-1 text-xs font-medium text-muted-foreground"
            title={sender !== m.senderName ? `Your nickname for ${m.senderName}` : undefined}
          >
            {sender}
          </span>
        )}
        <div className="flex max-w-full items-center gap-1">
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                className={cn(
                  'relative min-w-0 rounded-lg px-3 py-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap',
                  out ? 'bg-bubble-out text-bubble-out-foreground' : 'border bg-bubble-in',
                  m.mentionsMe && 'ring-1 ring-mention',
                  mediaOnly && 'bg-transparent p-0 border-0',
                )}
              >
                {m.replyTo && (
                  <button
                    type="button"
                    onClick={() => jumpTo(m.replyTo!.id)}
                    className="mb-1 block w-full border-l-2 border-current/40 pl-2 text-left text-xs opacity-80 hover:opacity-100"
                    title="Show the message you replied to"
                  >
                    <span className="font-medium">{quoted}</span>
                    <span className="line-clamp-2 whitespace-normal">{m.replyTo.text}</span>
                  </button>
                )}
                {!mediaOnly && <RichText text={m.text} selfName={selfName} highlight={highlight} />}
                {/* The details sit in the bubble's corner. An invisible copy at the end of the text keeps the last line clear of them. */}
                {cornerMeta && (
                  <>
                    <span className="invisible ml-3 inline-block align-baseline" aria-hidden>
                      {meta}
                    </span>
                    <span className="absolute right-3 bottom-[7px]">{meta}</span>
                  </>
                )}
                {media.map((x) => (
                  <MediaEmbed key={x.src} media={x} isPublic={isPublic} />
                ))}
                {!cornerMeta && !mediaOnly && <div className="mt-1 flex justify-end">{meta}</div>}
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onClick={copy}>Copy text</ContextMenuItem>
              {canReply && <ContextMenuItem onClick={reply}>Reply</ContextMenuItem>}
              {routable && <ContextMenuItem onClick={showOnMap}>{out ? 'Show relays on map' : 'Show route on map'}</ContextMenuItem>}
              {out && m.status === 'failed' && (
                <ContextMenuItem onClick={() => resend(m.id!).catch((e) => toast.error(errorText(e)))}>Send again</ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onClick={() => void db.messages.delete(m.id!)}>
                Delete
              </ContextMenuItem>
              {canReply && (
                <ContextMenuItem variant="destructive" onClick={block}>
                  Block {sender}
                </ContextMenuItem>
              )}
            </ContextMenuContent>
          </ContextMenu>
          {canReply && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  onClick={reply}
                  aria-label={`Reply to ${sender}`}
                >
                  <Reply className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Reply</TooltipContent>
            </Tooltip>
          )}
        </div>
        {mediaOnly && <div className="mt-0.5 px-1">{meta}</div>}
        {out && m.status === 'failed' && (
          <button
            className="mt-0.5 flex items-center gap-1 px-1 text-[11px] text-destructive hover:underline"
            onClick={() => resend(m.id!).catch((e) => toast.error(errorText(e)))}
          >
            <CircleAlert className="size-3" /> Not delivered. Retry
          </button>
        )}
      </div>
    </div>
  )
})

function Status({ m, onRelays }: { m: StoredMessage; onRelays?: () => void }) {
  if (m.status === 'sending')
    return (
      <span className="flex items-center gap-1" aria-label="Sending">
        <Clock className="size-3" />
        {m.attempt ? `retry ${m.attempt}` : ''}
      </span>
    )
  if (m.status === 'failed') return <CircleAlert className="size-3.5" aria-label="Not delivered" />
  if (m.status === 'delivered')
    return (
      <Tooltip>
        <TooltipTrigger className="flex items-center gap-1" aria-label="Delivered">
          <CheckCheck className="size-3.5" />
        </TooltipTrigger>
        <TooltipContent>
          Delivered{m.roundTripMs ? ` in ${(m.roundTripMs / 1000).toFixed(1)} s` : ''}
          {m.flood !== undefined ? (m.flood ? ' by flood' : ' along the stored path') : ''}
          {m.attempt ? `, on attempt ${m.attempt + 1}` : ''}
        </TooltipContent>
      </Tooltip>
    )
  // 'sent': channel posts have no ACK, but we can count repeaters heard relaying them.
  return (
    <span className="flex items-center gap-1" aria-label="Sent">
      <Check className="size-3" />
      {m.repeats !== undefined && m.repeats > 0 && (
        <Tooltip>
          <TooltipTrigger className={cn('flex items-center gap-0.5 underline-offset-2', onRelays && 'hover:underline')} onClick={onRelays}>
            <Repeat2 className="size-3" />
            {m.repeats}
          </TooltipTrigger>
          <TooltipContent>
            Heard {m.repeats} repeater{m.repeats === 1 ? '' : 's'} relay this{onRelays ? '. Click to see them on the map.' : ''}
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}

/** Scrolls to a message in the open chat and briefly highlights it. */
function jumpTo(id: number | undefined) {
  const el = id !== undefined ? document.getElementById(`msg-${id}`) : null
  if (!el) {
    toast('The original message isn\'t loaded', { description: 'It may be further back (scroll up to load more), or deleted.' })
    return
  }
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' })
  el.classList.add('bg-accent')
  setTimeout(() => el.classList.remove('bg-accent'), 1200)
}
