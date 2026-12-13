import { useState } from 'react'
import { ExternalLink, ImageOff, Image as ImageIcon, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { MediaRef } from '@/lib/media'
import { useSettings } from '@/store/settings'

export function MediaEmbed({ media, isPublic }: { media: MediaRef; isPublic: boolean }) {
  const pref = useSettings((s) => s.mediaPreview)
  const autoLoad = pref === 'always' || (pref === 'private' && !isPublic)
  const [revealed, setRevealed] = useState(false)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)

  if (pref === 'never') return null
  if (!autoLoad && !revealed) {
    return (
      <button
        onClick={() => setRevealed(true)}
        className="mt-1.5 flex items-center gap-2 rounded-md border bg-background/40 px-3 py-2 text-xs text-muted-foreground hover:bg-accent"
      >
        <ImageIcon className="size-4" />
        Load {media.kind} from {media.host}
      </button>
    )
  }
  if (failed) {
    return (
      <div className="mt-1.5 flex items-center gap-2 text-xs opacity-75">
        <ImageOff className="size-3.5" /> Could not load {media.kind} from {media.host}
      </div>
    )
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="mt-1.5 block max-w-[280px] overflow-hidden rounded-md border bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={`Open ${media.kind} from ${media.host}`}
      >
        {media.kind === 'video' ? (
          <video src={media.src} autoPlay loop muted playsInline className="block max-h-[280px] w-auto" onError={() => setFailed(true)} />
        ) : (
          <img
            src={media.src}
            alt={`Image from ${media.host}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="block max-h-[280px] w-auto"
            onError={() => setFailed(true)}
          />
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[min(90vw,960px)] gap-3 p-3 sm:max-w-[min(90vw,960px)]">
          <DialogTitle className="sr-only">Media from {media.host}</DialogTitle>
          <div className="flex max-h-[75vh] items-center justify-center overflow-hidden rounded-md bg-muted">
            {media.kind === 'video' ? (
              <video src={media.src} autoPlay loop muted playsInline controls className="max-h-[75vh] max-w-full" />
            ) : (
              <img src={media.src} alt={`Image from ${media.host}`} referrerPolicy="no-referrer" className="max-h-[75vh] max-w-full object-contain" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="truncate font-mono text-xs text-muted-foreground">{media.source}</span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => {
                void navigator.clipboard.writeText(media.source)
                toast.success('Link copied')
              }}
            >
              <Copy className="size-4" /> Copy link
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.meshcore.app.openExternal(media.source)}>
              <ExternalLink className="size-4" /> Open in browser
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
