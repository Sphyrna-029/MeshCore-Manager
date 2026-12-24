import { useRef, useState, type ComponentProps, type RefObject } from 'react'
import { Smile } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { EmojiPicker } from '@/features/media/EmojiPicker'

type Field = HTMLInputElement | HTMLTextAreaElement

/**
 * Puts text where the caret is in a text box, as if typed: the box's own onChange runs, with whatever it does to the
 * value, and the caret goes after what was put in. Nothing goes in past the box's maxLength.
 */
export function insertIntoField(el: Field, text: string) {
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? start
  const next = el.value.slice(0, start) + text + el.value.slice(end)
  if (el.maxLength > 0 && next.length > el.maxLength) return
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, next)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(start + text.length, start + text.length)
  })
}

/** The emoji picker for a text box, the one the chat box has: what's picked goes in where the caret is. */
export function EmojiButton({
  target,
  disabled,
  className,
  side = 'top',
}: {
  target: RefObject<Field | null>
  disabled?: boolean
  className?: string
  side?: 'top' | 'bottom'
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={cn('size-7 shrink-0 text-muted-foreground hover:text-foreground', className)}
          disabled={disabled}
          aria-label="Emoji"
          title="Emoji"
        >
          <Smile className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align="end"
        className="w-auto p-0"
        // On a touch screen, focusing the search would raise the keyboard over the emoji.
        onOpenAutoFocus={(e) => window.matchMedia('(pointer: coarse)').matches && e.preventDefault()}
        // Back to the box, not the button, so typing goes on where it was.
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          target.current?.focus()
        }}
      >
        <EmojiPicker
          onPick={(emoji) => {
            if (target.current) insertIntoField(target.current, emoji)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** A one-line text box with the emoji picker at its end. */
export function EmojiInput({ className, wrapperClassName, ref, ...props }: ComponentProps<typeof Input> & { wrapperClassName?: string }) {
  const own = useRef<HTMLInputElement | null>(null)
  return (
    <div className={cn('relative', wrapperClassName)}>
      <Input
        {...props}
        ref={(el) => {
          own.current = el
          if (typeof ref === 'function') ref(el)
          else if (ref) ref.current = el
        }}
        className={cn('pr-9', className)}
      />
      <EmojiButton target={own} disabled={props.disabled || props.readOnly} className="absolute top-1/2 right-1 -translate-y-1/2" />
    </div>
  )
}

/** A text area with the emoji picker in its corner. */
export function EmojiTextarea({ className, wrapperClassName, ref, ...props }: ComponentProps<typeof Textarea> & { wrapperClassName?: string }) {
  const own = useRef<HTMLTextAreaElement | null>(null)
  return (
    <div className={cn('relative', wrapperClassName)}>
      <Textarea
        {...props}
        ref={(el) => {
          own.current = el
          if (typeof ref === 'function') ref(el)
          else if (ref) ref.current = el
        }}
        className={cn('pr-9', className)}
      />
      <EmojiButton target={own} disabled={props.disabled || props.readOnly} className="absolute right-1 bottom-1" />
    </div>
  )
}
