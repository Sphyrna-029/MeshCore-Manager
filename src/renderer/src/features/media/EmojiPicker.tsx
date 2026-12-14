import { EmojiPicker as Picker } from 'frimousse'
import { Loader2 } from 'lucide-react'
import { resolveEmojiData } from '@/lib/emoji'
import { useSettings } from '@/store/settings'

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const recent = useSettings((s) => s.recentEmoji)
  const pushRecent = useSettings((s) => s.pushRecentEmoji)

  const pick = (e: string) => {
    pushRecent(e)
    onPick(e)
  }

  return (
    <div className="flex h-[360px] w-[min(340px,calc(100vw-1rem))] flex-col">
      <Picker.Root
        className="isolate flex h-full w-full flex-col"
        resolveEmojiData={resolveEmojiData}
        columns={9}
        onEmojiSelect={({ emoji }) => pick(emoji)}
      >
        <div className="p-2 pb-1">
          <Picker.Search
            // On a touch screen, focus would raise the keyboard over the emoji.
            autoFocus={!window.matchMedia('(pointer: coarse)').matches}
            placeholder="Search emoji"
            className="h-8 w-full rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </div>
        {recent.length > 0 && (
          <div className="px-2 pb-1">
            <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">Recent</p>
            <div className="flex flex-wrap">
              {recent.slice(0, 18).map((e) => (
                <button
                  key={e}
                  onClick={() => pick(e)}
                  className="flex size-8 items-center justify-center rounded-md text-lg hover:bg-accent"
                  aria-label={e}
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}
        <Picker.Viewport className="relative flex-1 outline-none">
          <Picker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </Picker.Loading>
          <Picker.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            No emoji found
          </Picker.Empty>
          <Picker.List
            className="select-none pb-1.5"
            components={{
              CategoryHeader: ({ category, ...props }) => (
                <div className="bg-popover px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground" {...props}>
                  {category.label}
                </div>
              ),
              Row: ({ children, ...props }) => (
                <div className="scroll-my-1 px-1.5" {...props}>
                  {children}
                </div>
              ),
              Emoji: ({ emoji, ...props }) => (
                <button
                  className="flex size-8 items-center justify-center rounded-md text-lg data-[active]:bg-accent"
                  {...props}
                >
                  {emoji.emoji}
                </button>
              ),
            }}
          />
        </Picker.Viewport>
        <div className="flex h-9 items-center gap-2 border-t px-2.5">
          <Picker.ActiveEmoji>
            {({ emoji }) =>
              emoji ? (
                <>
                  <span className="text-lg">{emoji.emoji}</span>
                  <span className="truncate text-xs text-muted-foreground">{emoji.label}</span>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">Pick an emoji</span>
              )
            }
          </Picker.ActiveEmoji>
          <Picker.SkinToneSelector className="ml-auto flex size-7 items-center justify-center rounded-md text-base hover:bg-accent" />
        </div>
      </Picker.Root>
    </div>
  )
}
