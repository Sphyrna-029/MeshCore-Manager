import { useEffect, useRef } from 'react'
import { MessagesSquare, Minus, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { STALE_FIX_MS, type MapMessage } from '@/lib/chatMap'
import { formatClock, formatDay, formatDuration } from '@/lib/format'
import { isMediaOnly } from '@/lib/media'
import { cn } from '@/lib/utils'
import { selectChatMessage, setChatMap, setChatMapConv, setChatMapMin, setChatPlaying, useChatMap } from '@/store/chatMap'
import { useMesh } from '@/store/mesh'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import type { ChatMapData } from './useChatMapData'

/** Time between messages while replaying. */
const STEP_MS = 1600

/** After a keyboard press, moves focus to the control that replaced the one pressed. Not after a mouse click. */
function focusSoon(pressed: Element, id: string) {
  if (pressed.matches(':focus-visible')) requestAnimationFrame(() => document.getElementById(id)?.focus())
}

/** What a message's position is based on, or why it has none. */
export function placeText(m: MapMessage): string {
  const p = m.place
  if (!p) return m.problem ?? 'No location'
  if (p.source === 'self') return 'Your radio’s location'
  if (p.source === 'advert') return 'Its advertised location'
  if (!p.fixAge || p.fixAge < STALE_FIX_MS) return 'Where it was at the time'
  return `Its last position, ${formatDuration(p.fixAge / 1000)} earlier`
}

/** A message's text for the map: mentions read as they do in Chats, and a lone image or GIF link as what it is. */
export const bubbleText = (text: string) => (isMediaOnly(text) ? 'Shared an image' : text.replace(/@\[([^\]]{1,32})\]/g, '@$1'))

/** The minimized message list: a button on the map that brings it back. */
export function ChatMapButton({ title }: { title: string | null }) {
  return (
    <Button
      id="chat-map-restore"
      size="sm"
      variant="outline"
      className="h-8 max-w-full bg-card"
      onClick={(e) => {
        setChatMapMin(false)
        focusSoon(e.currentTarget, 'chat-map-minimize')
      }}
      title="Show the message list"
    >
      <MessagesSquare className="size-4" />
      Chat
      {title && <span className="truncate font-normal text-muted-foreground">{title}</span>}
    </Button>
  )
}

/** A conversation's messages, each placed where its sender was, with a replay through them. */
export function ChatMapPanel({ data }: { data: ChatMapData }) {
  const { convKey, options, messages, cursor, following, nameOf } = data
  const playing = useChatMap((s) => s.playing)
  const deviceKey = useMesh((s) => s.deviceKey)
  const use24h = useSettings((s) => s.use24h)
  const list = useRef<HTMLOListElement>(null)
  const placed = messages.filter((m) => m.place).length

  // Replay: a step at a time, then back to following the newest. The list is rebuilt whenever a node is heard, so the
  // timer reads the latest one rather than restarting with it.
  const latest = useRef({ messages, cursor, following })
  latest.current = { messages, cursor, following }
  useEffect(() => {
    if (!playing) return
    const t = setInterval(() => {
      const { messages, cursor, following } = latest.current
      const next = messages[cursor + 1]
      selectChatMessage(following || !next ? null : next.id)
    }, STEP_MS)
    return () => clearInterval(t)
  }, [playing])

  // Keep the message the map shows in view: the newest while following. Only the list scrolls, so the controls above
  // it stay put.
  const shownId = messages[cursor]?.id
  useEffect(() => {
    const box = list.current
    const row = box?.querySelector<HTMLElement>(`[data-id="${shownId}"]`)
    if (!box || !row) return
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight
  }, [shownId, convKey])

  const time = (ms: number) => {
    const day = formatDay(ms)
    return `${day === 'Today' ? '' : `${day}, `}${formatClock(ms, use24h)}`
  }

  const step = (by: number) => {
    const i = cursor + by
    if (i >= messages.length) selectChatMessage(null)
    else if (i >= 0) selectChatMessage(messages[i].id)
  }
  const play = () => {
    if (playing) return setChatPlaying(false)
    // From the start when following the newest, else from where the map is.
    if (following && messages[0]) selectChatMessage(messages[0].id)
    setChatPlaying(true)
  }

  return (
    <section aria-label="Chat on the map" className="space-y-4 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Chat on the map</h2>
          <p className="text-xs text-muted-foreground">
            {messages.length ? `${placed} of ${messages.length} messages placed on the map` : 'Messages show where their senders were.'}
          </p>
        </div>
        <div className="flex">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={!convKey}
            onClick={() => convKey && useUi.getState().openConversation(convKey)}
            aria-label="Open in Chats"
            title="Open in Chats"
          >
            <MessagesSquare className="size-3.5" />
          </Button>
          <Button
            id="chat-map-minimize"
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={(e) => {
              setChatMapMin(true)
              focusSoon(e.currentTarget, 'chat-map-restore')
            }}
            aria-label="Minimize"
            title="Minimize. Messages still show on the map"
          >
            <Minus className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="size-7" onClick={() => setChatMap(false)} aria-label="Stop showing chat" title="Stop showing chat">
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {!deviceKey ? (
        <p className="text-sm text-muted-foreground">Connect a radio to see its conversations.</p>
      ) : !convKey ? (
        <p className="text-sm text-muted-foreground">No conversations yet.</p>
      ) : (
        <>
          <Select value={convKey} onValueChange={setChatMapConv}>
            <SelectTrigger size="sm" className="w-full" aria-label="Conversation">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.convKey} value={o.convKey}>
                  {o.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {messages.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon" className="size-8" disabled={cursor <= 0} onClick={() => step(-1)} aria-label="Previous message" title="Previous message">
                  <SkipBack className="size-3.5" />
                </Button>
                <Button variant="outline" size="icon" className="size-8" onClick={play} aria-label={playing ? 'Pause' : 'Replay'} title={playing ? 'Pause' : 'Replay the conversation'}>
                  {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                </Button>
                <Button variant="outline" size="icon" className="size-8" disabled={following} onClick={() => step(1)} aria-label="Next message" title="Next message">
                  <SkipForward className="size-3.5" />
                </Button>
                {!following && (
                  <Button variant="ghost" size="sm" className="ml-auto h-8" onClick={() => selectChatMessage(null)}>
                    Back to newest
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {following ? 'Showing each sender’s newest message' : `Showing the conversation as of ${time(messages[cursor].at).replace(/^(Today|Yesterday)/, (d) => d.toLowerCase())}`}
              </p>
            </div>
          )}

          {messages.length === 0 ? (
            <p className="text-sm text-muted-foreground">No messages in this conversation yet. New ones appear here and on the map.</p>
          ) : (
            // Its own scroll area, so the controls above stay in view. On phones it fits the sheet, which takes 55% of
            // the map, under the controls (about 16rem, with the top and bottom bars).
            <ol
              ref={list}
              aria-label="Messages"
              className="relative -mx-2 max-h-[max(6rem,calc(55dvh-16rem))] space-y-0.5 overflow-y-auto md:max-h-[55vh]"
            >
              {messages.map((m, i) => {
                const current = !following && i === cursor
                // Where a sender is placed is said when it changes, not on every message.
                const prev = messages.slice(0, i).findLast((x) => x.who === m.who && x.senderName === m.senderName)
                const place = placeText(m)
                const showPlace = !prev || placeText(prev) !== place || prev.place?.lat !== m.place?.lat || prev.place?.lon !== m.place?.lon
                return (
                  <li key={m.id} data-id={m.id}>
                    <button
                      onClick={() => selectChatMessage(m.id)}
                      aria-current={current || undefined}
                      className={cn(
                        'flex w-full flex-col rounded-md px-2 py-1.5 text-left transition-colors duration-150 hover:bg-accent/60',
                        current && 'bg-accent hover:bg-accent',
                        !following && i > cursor && 'opacity-60',
                      )}
                    >
                      <span className="flex items-baseline gap-2 text-xs">
                        <span className="truncate font-medium">{nameOf(m)}</span>
                        <span className="ml-auto shrink-0 text-muted-foreground">{time(m.at)}</span>
                      </span>
                      <span className="line-clamp-2 text-sm break-words">{bubbleText(m.text)}</span>
                      {showPlace && <span className="text-xs text-muted-foreground">{place}</span>}
                    </button>
                  </li>
                )
              })}
            </ol>
          )}

          <p className="text-xs text-muted-foreground">
            Tracked nodes are placed where their trail had them at the time. Others are placed at their advertised
            location, which may have changed since. Channel senders are matched by name, so a name used by more than one
            node can’t be placed.
          </p>
        </>
      )}
    </section>
  )
}
