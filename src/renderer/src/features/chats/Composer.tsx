import { useEffect, useMemo, useRef, useState } from 'react'
import { Reply, SendHorizontal, Smile, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { utf8 } from '@/lib/meshcore/bytes'
import { errorText, maxTextBytes, saveDraft, sendMessage } from '@/lib/session'
import { db } from '@/lib/db'
import { useMesh } from '@/store/mesh'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'
import { useSenderName } from '@/store/notes'
import { cn } from '@/lib/utils'
import { EmojiPicker } from '../media/EmojiPicker'
import { GifPicker } from '../media/GifPicker'

interface Props {
  convKey: string
  disabled?: boolean
  placeholder: string
  /** Names offered by @-mention autocomplete (channels and rooms). */
  mentionNames?: string[]
  allowMedia?: boolean
}

export function Composer({ convKey, disabled, placeholder, mentionNames, allowMedia = true }: Props) {
  const deviceKey = useMesh((s) => s.deviceKey)
  const selfName = useMesh((s) => s.selfInfo?.name)
  const sendOnEnter = useSettings((s) => s.sendOnEnter)
  const replyTo = useUi((s) => (s.replyTo?.convKey === convKey ? s.replyTo : null))
  const replyName = useSenderName(replyTo?.sender)
  const [text, setText] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [gifOpen, setGifOpen] = useState(false)
  const [mentionIdx, setMentionIdx] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // selfName changes the channel byte budget ("<name>: " prefix).
  const max = useMemo(() => maxTextBytes(convKey), [convKey, selfName])
  const used = utf8(withMention(text.trim())).length
  const over = used > max

  // Restore draft when switching conversations.
  useEffect(() => {
    let alive = true
    if (!deviceKey) return
    void db.conversations.get([deviceKey, convKey]).then((c) => {
      if (alive) setText(c?.draft ?? '')
    })
    return () => {
      alive = false
    }
  }, [convKey, deviceKey])

  // A reply goes out as "@[name] text"; the mention is added on send, unless it was typed.
  function withMention(t: string) {
    if (!replyTo || !t) return t
    const mention = `@[${replyTo.sender}]`
    return t.startsWith(mention) ? t : `${mention} ${t}`
  }
  const cancelReply = () => useUi.getState().set({ replyTo: null })

  // Picking Reply on a message puts the cursor here.
  useEffect(() => {
    if (replyTo) ref.current?.focus()
  }, [replyTo])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text])

  function update(v: string) {
    setText(v)
    clearTimeout(draftTimer.current)
    draftTimer.current = setTimeout(() => void saveDraft(convKey, v), 400)
  }

  function insertAtCursor(s: string) {
    const el = ref.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const next = text.slice(0, start) + s + text.slice(end)
    update(next)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + s.length, start + s.length)
    })
  }

  async function send(body = text) {
    const t = body.trim()
    if (!t || disabled) return
    const full = withMention(t)
    if (utf8(full).length > max) {
      toast.error('Too long for one message', { description: `${utf8(full).length} of ${max} bytes` })
      return
    }
    const reply = replyTo
    if (body === text) update('')
    cancelReply()
    try {
      await sendMessage(convKey, full, reply ? { id: reply.id, sender: reply.sender, text: reply.text.slice(0, 200) } : undefined)
    } catch (e) {
      toast.error('Not sent', { description: errorText(e) })
      if (body === text) update(t)
      if (reply) useUi.getState().set({ replyTo: reply })
    }
  }

  // @-mention autocomplete
  const caret = ref.current?.selectionStart ?? text.length
  const mentionMatch = mentionNames ? /(?:^|\s)@([^\s@[\]]{0,24})$/.exec(text.slice(0, caret)) : null
  const mentionOptions = useMemo(() => {
    if (!mentionMatch || !mentionNames) return []
    const q = mentionMatch[1].toLowerCase()
    return mentionNames.filter((n) => n.toLowerCase().includes(q) && n !== selfName).slice(0, 6)
  }, [mentionMatch?.[1], mentionNames, selfName])

  function applyMention(name: string) {
    if (!mentionMatch) return
    const start = caret - mentionMatch[1].length - 1
    const next = `${text.slice(0, start)}@[${name}] ${text.slice(caret)}`
    update(next)
    setMentionIdx(0)
    requestAnimationFrame(() => {
      const pos = start + name.length + 4
      ref.current?.focus()
      ref.current?.setSelectionRange(pos, pos)
    })
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (mentionOptions.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + mentionOptions.length) % mentionOptions.length)
        return
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault()
        applyMention(mentionOptions[mentionIdx % mentionOptions.length])
        return
      }
    }
    if (e.key === 'Escape' && replyTo) {
      e.preventDefault()
      cancelReply()
      return
    }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (sendOnEnter ? !e.shiftKey : e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void send()
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    if ([...e.clipboardData.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))) {
      e.preventDefault()
      toast.info("Images can't travel over LoRa", {
        description: 'Messages are limited to 160 bytes. Paste a link to an image or GIF instead and it will show inline.',
      })
    }
  }

  return (
    <div className="relative border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {mentionOptions.length > 0 && (
        <div className="absolute bottom-full left-3 mb-1 w-60 overflow-hidden rounded-md border bg-popover shadow-[0_2px_8px_rgba(0,0,0,0.08)]">
          {mentionOptions.map((n, i) => (
            <button
              key={n}
              onMouseDown={(e) => {
                e.preventDefault()
                applyMention(n)
              }}
              className={cn('block w-full truncate px-3 py-1.5 text-left text-sm', i === mentionIdx % mentionOptions.length && 'bg-accent')}
            >
              @{n}
            </button>
          ))}
        </div>
      )}
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 px-1 text-xs" aria-live="polite">
          <Reply className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="shrink-0">
            Replying to <span className="font-medium">{replyName}</span>
          </span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{replyTo.text}</span>
          <Button size="icon" variant="ghost" className="size-6 shrink-0" onClick={cancelReply} aria-label="Cancel reply" title="Cancel reply (Esc)">
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      <div
        className={cn(
          'flex items-end gap-1 rounded-lg border bg-card px-2 py-1.5 focus-within:ring-2 focus-within:ring-ring/40',
          over && 'border-destructive',
        )}
      >
        <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button size="icon" variant="ghost" className="size-8 shrink-0" disabled={disabled} aria-label="Emoji">
                  <Smile className="size-4" />
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>Emoji</TooltipContent>
          </Tooltip>
          <PopoverContent
            side="top"
            align="start"
            className="w-auto p-0"
            // On a touch screen, focusing the search would raise the keyboard over the emoji.
            onOpenAutoFocus={(e) => window.matchMedia('(pointer: coarse)').matches && e.preventDefault()}
          >
            <EmojiPicker onPick={(e) => insertAtCursor(e)} />
          </PopoverContent>
        </Popover>
        {allowMedia && (
          <Popover open={gifOpen} onOpenChange={setGifOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 shrink-0 px-2 font-mono text-[11px] font-semibold"
                    disabled={disabled}
                    aria-label="GIF or image link"
                  >
                    GIF
                  </Button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent>GIF or image link</TooltipContent>
            </Tooltip>
            <PopoverContent side="top" align="start" className="w-auto p-0">
              <GifPicker
                maxBytes={max}
                onPick={(url) => {
                  setGifOpen(false)
                  void send(url)
                }}
              />
            </PopoverContent>
          </Popover>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={text}
          disabled={disabled}
          onChange={(e) => update(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={placeholder}
          className="max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
        />
        {used > max * 0.7 && (
          <span className={cn('shrink-0 self-center font-mono text-[11px]', over ? 'text-destructive' : 'text-muted-foreground')}>
            {max - used}
          </span>
        )}
        <Button size="icon" className="size-8 shrink-0" disabled={disabled || !text.trim() || over} onClick={() => void send()} aria-label="Send">
          <SendHorizontal className="size-4" />
        </Button>
      </div>
    </div>
  )
}
